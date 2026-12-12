"""Guards for security controls that no other test would notice being removed."""

import base64
import hashlib
import hmac
import json
import os
import secrets
import subprocess
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.config import WEB_SESSION_COOKIE
from app.models.access_session import AccessSession
from app.models.user import User
from app.services import session_service
from app.services.admin_credentials import PASSWORD_HASH_ROUNDS, hash_password, verify_password

BACKEND = Path(__file__).resolve().parents[2]
LOGIN = "/api/v1/auth/admin/login"
PROFILE = "/api/v1/auth/me"
PASSWORD = "hardening test administrator password"
WEB_ORIGIN = "http://localhost:8081"


def make_admin(db_session, *, password_hash=None, active=True, email="hardening-admin@example.com"):
    user = User(
        full_name="Hardening administrator",
        phone_e164=f"+910{secrets.randbelow(10**10):010d}",
        email=email,
        role="admin",
        is_active=active,
        password_hash=password_hash or hash_password(PASSWORD),
    )
    db_session.add(user)
    db_session.commit()
    return user


def sign(claims: dict, header: dict | None = None) -> str:
    """A token signed with the real key, so only the claim checks can reject it."""
    encode = session_service._encode
    head = encode(json.dumps(header or session_service._HEADER, separators=(",", ":")).encode())
    body = encode(json.dumps(claims, separators=(",", ":")).encode())
    unsigned = f"{head}.{body}"
    return f"{unsigned}.{encode(hmac.digest(session_service._SIGNING_KEY, unsigned.encode('ascii'), 'sha256'))}"


def live_session(db_session, user, *, lifetime=3600) -> uuid.UUID:
    session_id = uuid.uuid4()
    db_session.add(AccessSession(id=session_id, user_id=user.id,
                                 expires_at=datetime.now(timezone.utc) + timedelta(seconds=lifetime)))
    db_session.commit()
    return session_id


# -- tokens ------------------------------------------------------------------

def test_a_token_living_longer_than_its_role_allows_is_refused(client, db_session):
    user = make_admin(db_session)
    session_id = live_session(db_session, user, lifetime=7 * 24 * 3600)
    now = int(time.time())
    claims = {"iss": "kezza-auth", "aud": "kezza-api", "sub": str(user.id), "jti": str(session_id),
              "role": "admin", "iat": now, "exp": now + 7 * 24 * 3600}  # admin tokens may live one hour
    token = sign(claims)

    with pytest.raises(ValueError):
        session_service.decode_access_token(token)
    assert client.get(PROFILE, headers={"Authorization": f"Bearer {token}"}).status_code == 401

    claims["exp"] = now + 3600  # the same token within the limit is fine, proving only the cap refused it
    assert client.get(PROFILE, headers={"Authorization": f"Bearer {sign(claims)}"}).status_code == 200


@pytest.mark.parametrize("claim, value", [("iss", "someone-else"), ("aud", "another-api")])
def test_a_token_for_another_issuer_or_audience_is_refused(client, db_session, claim, value):
    user = make_admin(db_session)
    session_id = live_session(db_session, user)
    now = int(time.time())
    claims = {"iss": "kezza-auth", "aud": "kezza-api", "sub": str(user.id), "jti": str(session_id),
              "role": "admin", "iat": now, "exp": now + 600}
    assert client.get(PROFILE, headers={"Authorization": f"Bearer {sign(claims)}"}).status_code == 200

    claims[claim] = value
    with pytest.raises(ValueError):
        session_service.decode_access_token(sign(claims))
    assert client.get(PROFILE, headers={"Authorization": f"Bearer {sign(claims)}"}).status_code == 401


# -- administrator sign-in ----------------------------------------------------

def test_a_deactivated_administrator_cannot_sign_in_and_looks_like_an_unknown_one(client, db_session):
    admin = make_admin(db_session, active=False)
    sessions_before = db_session.scalar(select(func.count()).select_from(AccessSession))

    deactivated = client.post(LOGIN, json={"email": admin.email, "password": PASSWORD})
    unknown = client.post(LOGIN, json={"email": "nobody-here@example.com", "password": PASSWORD})

    assert deactivated.status_code == unknown.status_code == 401
    assert deactivated.json() == unknown.json()  # no "inactive" hint that the account exists
    assert db_session.scalar(select(func.count()).select_from(AccessSession)) == sessions_before


def test_a_legacy_password_hash_is_upgraded_at_the_next_sign_in(client, db_session):
    salt = os.urandom(16)
    derived = hashlib.pbkdf2_hmac("sha256", PASSWORD.encode(), salt, 260_000)
    encode = lambda raw: base64.urlsafe_b64encode(raw).decode().rstrip("=")  # noqa: E731
    legacy = f"pbkdf2_sha256$260000${encode(salt)}${encode(derived)}"
    admin = make_admin(db_session, password_hash=legacy)

    assert client.post(LOGIN, json={"email": admin.email, "password": PASSWORD}).status_code == 200
    db_session.refresh(admin)
    assert admin.password_hash.startswith(f"pbkdf2_sha256${PASSWORD_HASH_ROUNDS}$")
    assert verify_password(PASSWORD, admin.password_hash)
    assert not verify_password("a different password", admin.password_hash)


# -- browser sessions ----------------------------------------------------------

def test_a_session_cookie_is_ignored_for_a_foreign_origin(client, db_session):
    user = make_admin(db_session)
    client.cookies.set(WEB_SESSION_COOKIE, session_service.issue_access_token(user, db_session))
    db_session.commit()

    trusted = client.get(PROFILE, headers={"X-Kezza-Web": "1", "Origin": WEB_ORIGIN})
    assert trusted.status_code == 200, trusted.text

    foreign = client.get(PROFILE, headers={"X-Kezza-Web": "1", "Origin": "https://attacker.example"})
    assert foreign.status_code == 403
    assert "access-control-allow-origin" not in foreign.headers
    assert client.get(PROFILE).status_code == 401  # without the web header the cookie is never read


# -- HTTP hardening --------------------------------------------------------------

def test_every_response_carries_the_security_headers(client):
    for path in ("/health", PROFILE):
        headers = client.get(path).headers
        assert headers["x-frame-options"] == "DENY"
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["referrer-policy"] == "no-referrer"
        assert "camera=()" in headers["permissions-policy"]
    api = client.get(PROFILE).headers
    assert "frame-ancestors 'none'" in api["content-security-policy"]
    assert api["cache-control"] == "no-store"


def test_oversized_request_bodies_are_refused(client):
    huge = {"email": "a@example.com", "password": "p" * 64, "padding": "x" * (300 * 1024)}
    declared = client.post(LOGIN, json=huge)
    assert declared.status_code == 413

    def streamed():
        yield b'{"email": "a@example.com", "password": "' + b"p" * 64 + b'", "padding": "'
        for _ in range(10):
            yield b"x" * (32 * 1024)
        yield b'"}'

    chunked = client.post(LOGIN, content=streamed(), headers={"Content-Type": "application/json"})
    assert chunked.status_code == 413


def test_production_refuses_plain_http_but_allows_health_probes(client, monkeypatch):
    monkeypatch.setattr("app.http_security.IS_PRODUCTION", True)
    plain = client.get(PROFILE)
    assert plain.status_code == 400 and plain.json() == {"detail": "HTTPS is required"}
    assert client.get("/health").status_code == 200

    secure = client.get(f"https://testserver{PROFILE}")
    assert secure.status_code == 401  # reaches the API and is asked to sign in
    assert secure.headers["strict-transport-security"].startswith("max-age=")


PRODUCTION_PROBE = r"""
import json
from fastapi.testclient import TestClient
from app.main import app
https = TestClient(app, base_url="https://api.kezza.test")
http = TestClient(app, base_url="http://api.kezza.test")
print(json.dumps({
    "docs": [app.docs_url, app.redoc_url, app.openapi_url],
    "status": {p: https.get(p).status_code for p in ("/docs", "/redoc", "/openapi.json")},
    "root": https.get("/").json(),
    "plain_http": http.get("/api/v1/auth/me").status_code,
    "hsts": https.get("/api/v1/auth/me").headers.get("strict-transport-security"),
    "unknown_host": TestClient(app, base_url="https://evil.test").get("/health").status_code,
}))
"""


def test_production_build_hides_api_docs_and_enforces_https(tmp_path):
    empty_env_file = tmp_path / "empty.env"
    empty_env_file.write_text("")
    keep = {k: v for k, v in os.environ.items()
            if not k.startswith(("APP_ENV", "JWT_SECRET", "PAYMENT_", "DEV_OTP", "SMS_", "MSG91_", "DB_",
                                 "DATABASE_URL", "ADMIN_MFA", "WEB_", "API_ALLOWED", "GOOGLE_"))}
    env = {
        **keep,
        "PYTHONPATH": str(BACKEND),
        "KEZZA_BACKEND_ENV": str(empty_env_file),
        "APP_ENV": "production",
        "JWT_SECRET": secrets.token_urlsafe(48),
        "ADMIN_MFA_KEY": base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip("="),
        "API_ALLOWED_HOSTS": "api.kezza.test",
        "DATABASE_URL": "postgresql+psycopg://kezza:unused@db.kezza.test/kezza?sslmode=verify-full",
    }
    result = subprocess.run([sys.executable, "-c", PRODUCTION_PROBE], cwd=BACKEND, env=env,
                            capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stderr[-2000:]
    probe = json.loads(result.stdout.strip().splitlines()[-1])

    assert probe["docs"] == [None, None, None]
    assert probe["status"] == {"/docs": 404, "/redoc": 404, "/openapi.json": 404}
    assert probe["root"] == {"status": "ok"}  # no version or route map for strangers
    assert probe["plain_http"] == 400
    assert probe["hsts"] and probe["hsts"].startswith("max-age=")
    assert probe["unknown_host"] == 400
