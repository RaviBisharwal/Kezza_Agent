from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest

from app.admin_cli import provision_agent, reset_admin_password
from app.config import DEV_OTP_CODE
from app.models.user import User
from app.services.admin_credentials import encrypt_totp_secret, find_totp_step, hash_password, validate_new_admin_password
from app.services.auth_service import ADMIN_LOCKOUT_THRESHOLD

LOGIN = "/api/v1/auth/admin/login"
PROFILE = "/api/v1/auth/me"
PASSWORD = "local administrator test password"
SECOND_PASSWORD = "updated administrator test password"
SECRET = b"12345678901234567890"


@contextmanager
def operator_session(session):
    with session.begin():
        yield session


@pytest.fixture
def admin(db_session):
    admin = User(
        phone_e164="+9100000000000",
        full_name="Test Administrator",
        role="admin",
        email="admin-credentials@example.com",
        password_hash=hash_password(PASSWORD),
    )
    db_session.add(admin)
    db_session.commit()
    return admin


def test_failed_signins_lock_the_account_and_expiry_allows_recovery(client, db_session, admin):
    credentials = {"email": admin.email, "password": "incorrect test password"}
    for _ in range(ADMIN_LOCKOUT_THRESHOLD):
        assert client.post(LOGIN, json=credentials).status_code == 401
    assert admin.admin_locked_until is not None

    credentials["password"] = PASSWORD
    locked = client.post(LOGIN, json=credentials)
    missing = client.post(LOGIN, json={**credentials, "email": "unknown-admin@example.com"})
    assert locked.status_code == missing.status_code == 401
    assert locked.json() == missing.json()
    assert "access_token" not in locked.json()

    admin.admin_locked_until = datetime.now(timezone.utc) - timedelta(seconds=1)
    db_session.commit()
    success = client.post(LOGIN, json=credentials)
    assert success.status_code == 200
    assert admin.admin_failed_attempts == 0
    assert admin.admin_locked_until is None


def test_production_requires_mfa_and_enrolled_codes_are_single_use(client, db_session, admin):
    credentials = {"email": admin.email, "password": PASSWORD}
    with patch("app.services.auth_service.APP_ENV", "production"):
        assert client.post(LOGIN, json=credentials).status_code == 401
        admin.admin_totp_secret = encrypt_totp_secret(admin.id, SECRET)
        db_session.commit()
        credentials["totp_code"] = "287082"  # Six-digit form of the first RFC 6238 SHA-1 vector.
        with patch("app.services.auth_service.datetime") as clock:
            clock.now.return_value = datetime.fromtimestamp(59, timezone.utc)
            success = client.post(LOGIN, json=credentials)
            assert success.status_code == 200, success.text
            assert admin.admin_totp_last_step == 1
            replay = client.post(LOGIN, json=credentials)
            assert replay.status_code == 401
            assert "access_token" not in replay.json()


def test_enrollment_code_rejects_outside_window_and_non_ascii_digits():
    assert find_totp_step(SECRET, "287082", now=59) == 1
    assert find_totp_step(SECRET, "287082", now=90) is None
    assert find_totp_step(SECRET, "２８７０８２", now=59) is None


@pytest.mark.parametrize("password", ["short password", "a" * 15, "Password123456789!"])
def test_weak_new_administrator_passwords_are_rejected(password):
    with pytest.raises(ValueError):
        validate_new_admin_password(password, "admin@example.com")


def test_password_reset_requires_new_password_and_revokes_sessions(client, db_session, admin):
    credentials = {"email": admin.email, "password": PASSWORD}
    old_session = client.post(LOGIN, json=credentials).json()["access_token"]
    headers = {"Authorization": f"Bearer {old_session}"}
    assert client.get(PROFILE, headers=headers).status_code == 200

    db_session.rollback()
    with patch("app.admin_cli.SessionLocal") as sessions:
        sessions.begin.side_effect = lambda: operator_session(db_session)
        with pytest.raises(ValueError, match="different from the current password"):
            reset_admin_password(credentials["email"], PASSWORD)
        db_session.rollback()
        reset_admin_password(credentials["email"], SECOND_PASSWORD)

    assert client.get(PROFILE, headers=headers).status_code == 401
    assert client.post(LOGIN, json=credentials).status_code == 401
    assert client.post(LOGIN, json={**credentials, "password": SECOND_PASSWORD}).status_code == 200


def test_approved_agents_sign_in_when_public_enrollment_is_disabled(client, db_session):
    phone = "+919821117011"
    phone_payload = {"phone_e164": phone}
    verify_payload = {**phone_payload, "otp_code": DEV_OTP_CODE}
    assert client.post("/api/v1/auth/otp/request", json=phone_payload).status_code == 200
    verified = client.post("/api/v1/auth/otp/verify", json=verify_payload)
    registration_token = verified.json()["registration_token"]
    with patch("app.services.auth_service.ALLOW_PUBLIC_AGENT_REGISTRATION", False):
        rejected = client.post("/api/v1/auth/register", json={
            **phone_payload, "full_name": "Unapproved Agent", "role": "agent",
            "registration_token": registration_token,
        })
        assert rejected.status_code == 403
        assert "access_token" not in rejected.json()

        db_session.rollback()
        with patch("app.admin_cli.SessionLocal") as sessions:
            sessions.begin.side_effect = lambda: operator_session(db_session)
            # Operators may type the 10 digits without +91.
            provision_agent("Approved Agent", "98211 17011")

        assert client.post("/api/v1/auth/otp/request", json=phone_payload).status_code == 200
        signed_in = client.post("/api/v1/auth/otp/verify", json=verify_payload)
        assert signed_in.status_code == 200
        assert signed_in.json()["user"]["role"] == "agent"
        assert signed_in.json()["user"]["agent_id"]
