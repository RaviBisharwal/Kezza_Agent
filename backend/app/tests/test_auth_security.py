"""Authentication API checks runnable with Python's standard unittest runner."""

import base64
import json
import os
import time
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import patch

os.environ["APP_ENV"] = "test"
os.environ["JWT_SECRET"] = "test-auth-secret-that-is-long-enough-for-hmac"
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["PAYMENT_VERIFICATION_API_KEY"] = "test-only-payment-key-for-automated-journey"

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import sessionmaker

from app.base import Base
from app.config import DEV_OTP_CODE
from app.database import get_db
from app.main import app as fastapi_app
import app.models  # noqa: F401
from app.models.otp import OtpRequest
from app.models.agent import Agent
from app.models.branch import Branch
from app.models.patient import Patient
from app.models.points import PointsLedger
from app.models.referral import Referral
from app.models.commission import CommissionTier
from app.models.user import User
from app.services.auth_service import (
    OTP_MAX_FAILED_ATTEMPTS,
    OTP_MAX_REQUESTS_PER_WINDOW,
    _b64url_encode,
    _otp_digest,
    _registration_signature,
    create_access_token,
    create_registration_token,
    decode_access_token,
    has_registration_proof,
    has_verified_otp,
    hash_password,
    verify_otp_code,
    verify_password,
)
from app.services.session_service import issue_access_token


test_engine = create_engine(
    "sqlite:///:memory:",
    connect_args={"check_same_thread": False},
)
TestSession = sessionmaker(
    bind=test_engine,
    autoflush=False,
    expire_on_commit=False,
)
Base.metadata.create_all(bind=test_engine)

# DEV_OTP_CODE can be overridden by a local .env, so derive a code that never matches it.
WRONG_OTP_CODE = "000000" if DEV_OTP_CODE != "000000" else "111111"


class AuthenticationSecurityTests(unittest.TestCase):
    def setUp(self):
        self.connection = test_engine.connect()
        self.transaction = self.connection.begin()
        self.connection.exec_driver_sql("BEGIN")
        self.db = TestSession(bind=self.connection, join_transaction_mode="create_savepoint")

        def override_get_db():
            yield self.db

        fastapi_app.dependency_overrides[get_db] = override_get_db
        self.client = TestClient(fastapi_app)
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        fastapi_app.dependency_overrides.clear()
        self.db.close()
        if self.transaction.is_active:
            self.transaction.rollback()
        self.connection.close()

    def test_authentication_accepts_only_indian_ten_digit_mobile_numbers(self):
        for phone in (
            "+27821234567",
            "+915123456789",
            "+91912345678",
            "+9191234567890",
        ):
            with self.subTest(phone=phone):
                response = self.client.post(
                    "/api/v1/auth/otp/request",
                    json={"phone_e164": phone},
                )
                self.assertEqual(response.status_code, 422)

        valid = self.client.post(
            "/api/v1/auth/otp/request",
            json={"phone_e164": "+919876543210"},
        )
        self.assertEqual(valid.status_code, 200, valid.text)

    def test_otp_is_not_stored_as_plaintext_and_is_single_use(self):
        phone = "+919821234567"
        request = self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})
        self.assertEqual(request.status_code, 200)
        self.assertNotIn("dev_code", request.json())
        code = DEV_OTP_CODE

        record = self.db.scalars(
            select(OtpRequest).where(OtpRequest.phone_e164 == phone)
        ).first()
        self.assertIsNotNone(record)
        self.assertNotEqual(record.otp_code, code)
        self.assertEqual(len(record.otp_code), 43)

        verified = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": phone, "otp_code": code},
        )
        self.assertEqual(verified.status_code, 200)
        self.assertEqual(verified.json()["status"], "needs_registration")

        replay = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": phone, "otp_code": code},
        )
        self.assertEqual(replay.status_code, 400)

    def test_otp_request_is_rate_limited_during_resend_cooldown(self):
        phone = "+919821234568"
        first = self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})
        second = self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 429)
        self.assertEqual(second.headers.get("retry-after"), "60")

    def test_only_the_latest_otp_challenge_can_be_verified(self):
        phone = "+919821234571"
        self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})
        newer_verified_challenge = OtpRequest(
            phone_e164=phone,
            otp_code=_otp_digest(phone, "654321"),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
            is_verified=True,
            created_at=datetime.now(timezone.utc) + timedelta(seconds=1),
        )
        self.db.add(newer_verified_challenge)
        self.db.commit()

        self.assertFalse(verify_otp_code(phone, "123456", self.db))

    def test_latest_otp_is_selected_when_creation_timestamps_match(self):
        phone = "+919821234572"
        created = datetime.now(timezone.utc).replace(microsecond=0)
        self.db.add_all([
            OtpRequest(
                id=uuid.UUID(int=2), phone_e164=phone,
                otp_code=_otp_digest(phone, DEV_OTP_CODE), created_at=created,
                expires_at=created + timedelta(minutes=10), is_verified=True,
            ),
            OtpRequest(
                id=uuid.UUID(int=1), phone_e164=phone,
                otp_code=_otp_digest(phone, DEV_OTP_CODE), created_at=created,
                expires_at=created + timedelta(minutes=10, milliseconds=500),
            ),
        ])
        self.db.flush()

        response = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": phone, "otp_code": DEV_OTP_CODE},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "needs_registration")

    def _verify(self, phone, code):
        return self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": phone, "otp_code": code},
        )

    def _request_code(self, phone):
        return self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})

    def _lock_out(self, phone):
        """Use every allowed wrong guess on the phone's current code; return the last response."""
        for _ in range(OTP_MAX_FAILED_ATTEMPTS):
            response = self._verify(phone, WRONG_OTP_CODE)
        return response

    def test_otp_challenge_is_locked_after_repeated_wrong_codes(self):
        phone = "+919821234581"
        self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})

        for attempt in range(1, OTP_MAX_FAILED_ATTEMPTS):
            with self.subTest(attempt=attempt):
                self.assertEqual(self._verify(phone, WRONG_OTP_CODE).status_code, 400)

        # The last allowed guess burns the challenge and tells the user to start over.
        burned = self._verify(phone, WRONG_OTP_CODE)
        self.assertEqual(burned.status_code, 429)
        self.assertIn("Request a new code", burned.json()["detail"])

        # The correct code is rejected too, and no session or registration step is granted.
        locked = self._verify(phone, DEV_OTP_CODE)
        self.assertEqual(locked.status_code, 429)
        self.assertNotIn("access_token", locked.json())

        record = self.db.scalars(select(OtpRequest).where(OtpRequest.phone_e164 == phone)).one()
        self.assertEqual(record.failed_attempts, OTP_MAX_FAILED_ATTEMPTS)
        self.assertFalse(record.is_verified)
        self.assertFalse(has_verified_otp(phone, self.db))

    def test_correct_code_still_works_after_some_wrong_guesses(self):
        phone = "+919821234582"
        self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})
        for _ in range(OTP_MAX_FAILED_ATTEMPTS - 1):
            self.assertEqual(self._verify(phone, WRONG_OTP_CODE).status_code, 400)

        response = self._verify(phone, DEV_OTP_CODE)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "needs_registration")

    def test_new_otp_challenge_after_lockout_starts_with_a_clean_count(self):
        phone, other_phone = "+919821234583", "+919821234584"
        # Old enough that the resend cooldown has passed, but still unexpired.
        created = datetime.now(timezone.utc) - timedelta(minutes=2)
        self.db.add(OtpRequest(
            phone_e164=phone, otp_code=_otp_digest(phone, DEV_OTP_CODE),
            created_at=created, expires_at=created + timedelta(minutes=10),
            failed_attempts=OTP_MAX_FAILED_ATTEMPTS,
        ))
        self.db.commit()
        self.assertEqual(self._verify(phone, DEV_OTP_CODE).status_code, 429)

        # The lock belongs to that phone's challenge only.
        self.client.post("/api/v1/auth/otp/request", json={"phone_e164": other_phone})
        self.assertEqual(self._verify(other_phone, DEV_OTP_CODE).status_code, 200)

        renewed = self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})
        self.assertEqual(renewed.status_code, 200, renewed.text)
        response = self._verify(phone, DEV_OTP_CODE)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "needs_registration")

    def test_wrong_codes_are_not_counted_against_used_or_expired_challenges(self):
        used_phone, expired_phone = "+919821234585", "+919821234586"
        now = datetime.now(timezone.utc)
        used = OtpRequest(
            phone_e164=used_phone, otp_code=_otp_digest(used_phone, DEV_OTP_CODE),
            created_at=now, expires_at=now + timedelta(minutes=10), is_verified=True,
        )
        # A challenge that was locked earlier reports "expired" once it lapses.
        expired = OtpRequest(
            phone_e164=expired_phone, otp_code=_otp_digest(expired_phone, DEV_OTP_CODE),
            created_at=now - timedelta(minutes=11), expires_at=now - timedelta(minutes=1),
            failed_attempts=OTP_MAX_FAILED_ATTEMPTS,
        )
        self.db.add_all([used, expired])
        self.db.commit()

        for phone in (used_phone, expired_phone):
            with self.subTest(phone=phone):
                response = self._verify(phone, WRONG_OTP_CODE)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["detail"], "Invalid or expired verification code")
        self.db.refresh(used)
        self.assertEqual(used.failed_attempts, 0)

    def test_otp_request_window_cap_returns_429_with_the_remaining_window(self):
        phone = "+919821234587"
        now = datetime.now(timezone.utc)
        # Spread over the window and all older than the resend cooldown, so only the cap applies.
        for minutes_ago in (10, 8, 6, 4, 2):
            created = now - timedelta(minutes=minutes_ago)
            self.db.add(OtpRequest(
                phone_e164=phone, otp_code=_otp_digest(phone, DEV_OTP_CODE),
                created_at=created, expires_at=created + timedelta(minutes=10),
            ))
        self.db.commit()

        capped = self._request_code(phone)
        self.assertEqual(capped.status_code, 429, capped.text)
        # The oldest code leaves the 15-minute window in about 5 minutes.
        self.assertTrue(60 < int(capped.headers["retry-after"]) <= 300, capped.headers)
        count = len(self.db.scalars(select(OtpRequest).where(OtpRequest.phone_e164 == phone)).all())
        self.assertEqual(count, OTP_MAX_REQUESTS_PER_WINDOW)

    def test_locked_out_code_can_be_replaced_immediately(self):
        phone = "+919821234591"
        self.assertEqual(self._request_code(phone).status_code, 200)
        self.assertEqual(self._lock_out(phone).status_code, 429)

        # No resend wait for a code that can no longer be used.
        renewed = self._request_code(phone)
        self.assertEqual(renewed.status_code, 200, renewed.text)
        response = self._verify(phone, DEV_OTP_CODE)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "needs_registration")

    def test_resend_cooldown_still_applies_until_the_code_is_locked_out(self):
        phone = "+919821234592"
        self._request_code(phone)
        for _ in range(OTP_MAX_FAILED_ATTEMPTS - 1):
            self.assertEqual(self._verify(phone, WRONG_OTP_CODE).status_code, 400)

        waiting = self._request_code(phone)
        self.assertEqual(waiting.status_code, 429, waiting.text)
        self.assertTrue(0 < int(waiting.headers["retry-after"]) <= 60, waiting.headers)

    def test_request_cap_still_bounds_guesses_when_every_code_is_locked_out(self):
        phone = "+919821234593"
        for _ in range(OTP_MAX_REQUESTS_PER_WINDOW):
            self.assertEqual(self._request_code(phone).status_code, 200)
            self.assertEqual(self._lock_out(phone).status_code, 429)

        # Skipping the cooldown must not let a phone mint unlimited codes, and so unlimited guesses.
        capped = self._request_code(phone)
        self.assertEqual(capped.status_code, 429, capped.text)
        self.assertGreater(int(capped.headers["retry-after"]), 60)  # the window cap, not the 60s wait
        codes = self.db.scalars(select(OtpRequest).where(OtpRequest.phone_e164 == phone)).all()
        self.assertEqual(len(codes), OTP_MAX_REQUESTS_PER_WINDOW)
        self.assertEqual(sum(code.failed_attempts for code in codes), OTP_MAX_REQUESTS_PER_WINDOW * OTP_MAX_FAILED_ATTEMPTS)

    def test_registration_requires_verified_otp_and_rejects_duplicate_account(self):
        phone = "+919821234569"
        payload = {"phone_e164": phone, "full_name": "Kezza Patient", "role": "patient",
                   "registration_token": "not-a-real-token"}
        unauthorized = self.client.post("/api/v1/auth/register", json=payload)
        self.assertEqual(unauthorized.status_code, 401)

        otp_request = self.client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})
        code = DEV_OTP_CODE
        verification = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": phone, "otp_code": code},
        )
        self.assertEqual(verification.status_code, 200)
        payload["registration_token"] = verification.json()["registration_token"]

        registration = self.client.post("/api/v1/auth/register", json=payload)
        self.assertEqual(registration.status_code, 200, registration.text)
        duplicate = self.client.post("/api/v1/auth/register", json=payload)
        self.assertEqual(duplicate.status_code, 409)

    # -- registration proof -------------------------------------------------

    def _verified_registration_token(self, phone):
        self.assertEqual(self._request_code(phone).status_code, 200)
        verified = self._verify(phone, DEV_OTP_CODE)
        self.assertEqual(verified.status_code, 200, verified.text)
        self.assertEqual(verified.json()["status"], "needs_registration")
        return verified.json()["registration_token"]

    def _register(self, phone, token, **extra):
        body = {"phone_e164": phone, "full_name": "New Patient", "role": "patient"}
        if token is not None:
            body["registration_token"] = token
        return self.client.post("/api/v1/auth/register", json={**body, **extra})

    def test_registration_needs_the_token_returned_to_the_person_who_verified(self):
        victim, attacker = "+919821110051", "+919821110052"
        victim_token = self._verified_registration_token(victim)
        attacker_token = self._verified_registration_token(attacker)

        # The victim has verified, but knowing the number is not enough to register it.
        self.assertEqual(self._register(victim, None).status_code, 422)
        self.assertEqual(self._register(victim, "not-a-token").status_code, 401)
        # A genuine token for a different number does not work either.
        self.assertEqual(self._register(victim, attacker_token).status_code, 401)
        # Nor does an ordinary session token, which is signed with a different key.
        access = create_access_token({"sub": str(uuid.uuid4()), "phone": victim})
        self.assertEqual(self._register(victim, access).status_code, 401)
        self.assertIsNone(self.db.scalar(select(User).where(User.phone_e164 == victim)))

        registered = self._register(victim, victim_token)
        self.assertEqual(registered.status_code, 200, registered.text)
        self.assertEqual(registered.json()["user"]["phone_e164"], victim)

    def test_registration_token_cannot_be_forged_or_altered(self):
        phone, other = "+919821110053", "+919821110054"
        token = self._verified_registration_token(phone)
        body, signature = token.split(".")

        flipped = ("A" if signature[0] != "A" else "B") + signature[1:]
        self.assertEqual(self._register(phone, f"{body}.{flipped}").status_code, 401)
        # Re-pointing a signed token at another number invalidates it.
        self._verified_registration_token(other)
        claims = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        claims["phone"] = other
        forged = base64.urlsafe_b64encode(json.dumps(claims, separators=(",", ":")).encode()).decode().rstrip("=")
        self.assertEqual(self._register(other, f"{forged}.{signature}").status_code, 401)
        for broken in (body, f"{body}.", f".{signature}", f"{body}.{signature}.x", token[:-1]):
            with self.subTest(token=broken[:12]):
                self.assertEqual(self._register(phone, broken).status_code, 401)
        self.assertEqual(self._register(phone, token).status_code, 200)

    def test_registration_token_ends_with_its_challenge(self):
        phone = "+919821110055"
        first = self._verified_registration_token(phone)

        # Asking for a new code replaces the verified one, so the old proof stops working.
        self.assertEqual(self._request_code(phone).status_code, 200)
        self.assertEqual(self._register(phone, first).status_code, 401)

        # Verifying the new code does not revive the old token; only the new one works.
        second = self._verify(phone, DEV_OTP_CODE).json()["registration_token"]
        self.assertNotEqual(first, second)
        self.assertEqual(self._register(phone, first).status_code, 401)
        self.assertEqual(self._register(phone, second).status_code, 200)

    def test_registration_token_must_name_the_phone_it_is_used_for(self):
        phone, other = "+919821110059", "+919821110060"
        challenge = OtpRequest(
            phone_e164=phone, otp_code=_otp_digest(phone, DEV_OTP_CODE),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=5), is_verified=True,
        )
        self.db.add(challenge)
        self.db.flush()
        # Correctly signed and naming the right challenge, but for a different number.
        claims = {"phone": other, "challenge": str(challenge.id), "exp": int(time.time()) + 300}
        body = _b64url_encode(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
        token = f"{body}.{_registration_signature(body)}"

        self.assertFalse(has_registration_proof(phone, token, self.db))
        self.assertTrue(has_registration_proof(phone, create_registration_token(phone, challenge), self.db))

    def test_registration_token_is_refused_once_expired(self):
        phone = "+919821110056"
        challenge = OtpRequest(
            phone_e164=phone, otp_code=_otp_digest(phone, DEV_OTP_CODE),
            expires_at=datetime.now(timezone.utc) - timedelta(seconds=1), is_verified=True,
        )
        self.db.add(challenge)
        self.db.flush()
        self.assertEqual(self._register(phone, create_registration_token(phone, challenge)).status_code, 401)

        live = OtpRequest(
            phone_e164="+919821110057", otp_code=_otp_digest("+919821110057", DEV_OTP_CODE),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=5), is_verified=True,
        )
        self.db.add(live)
        self.db.flush()
        token = create_registration_token("+919821110057", live)
        self.assertTrue(has_registration_proof("+919821110057", token, self.db))
        with patch("app.services.auth_service.time.time", return_value=time.time() + 3600):
            self.assertFalse(has_registration_proof("+919821110057", token, self.db))

    def test_only_new_phones_receive_a_registration_token(self):
        user = User(phone_e164="+919821110058", full_name="Returning Agent", role="agent")
        self.db.add(user)
        self.db.flush()
        self.db.add(Agent(user_id=user.id, agent_code="AGT-TOKEN58", status="active"))
        self.db.commit()
        self.assertEqual(self._request_code(user.phone_e164).status_code, 200)
        signed_in = self._verify(user.phone_e164, DEV_OTP_CODE)
        self.assertEqual(signed_in.status_code, 200, signed_in.text)
        self.assertIn("access_token", signed_in.json())
        self.assertNotIn("registration_token", signed_in.json())

    # -- administrators never sign in with a phone code ----------------------

    def _admin(self, phone="+919821110061", email="admin-61@example.com", password="correct horse battery"):
        admin = User(
            phone_e164=phone, full_name="Test Administrator", role="admin",
            email=email, password_hash=hash_password(password),
        )
        self.db.add(admin)
        self.db.commit()
        return admin

    def test_admin_phone_code_never_signs_in_an_administrator(self):
        admin = self._admin()

        requested = self._request_code(admin.phone_e164)
        other = self._request_code("+919821110062")
        # Same answer as for any number, so the endpoint does not reveal who is an admin.
        self.assertEqual(requested.status_code, 200, requested.text)
        self.assertEqual(requested.json(), other.json())
        self.assertEqual(requested.json()["resend_after_seconds"], 60)
        # Nothing is sent: no code exists for the admin's number.
        self.assertEqual(
            self.db.scalars(select(OtpRequest).where(OtpRequest.phone_e164 == admin.phone_e164)).all(), [],
        )

        verified = self._verify(admin.phone_e164, DEV_OTP_CODE)
        self.assertEqual(verified.status_code, 400)
        self.assertEqual(verified.json()["detail"], "Invalid or expired verification code")
        self.assertNotIn("access_token", verified.json())

    def test_admin_cannot_use_a_code_issued_before_the_account_became_admin(self):
        user = User(phone_e164="+919821110063", full_name="Soon Admin", role="patient", email="soon@example.com")
        self.db.add(user)
        self.db.commit()
        self.assertEqual(self._request_code(user.phone_e164).status_code, 200)
        user.role = "admin"
        self.db.commit()

        verified = self._verify(user.phone_e164, DEV_OTP_CODE)
        self.assertEqual(verified.status_code, 400)
        self.assertNotIn("access_token", verified.json())
        record = self.db.scalars(select(OtpRequest).where(OtpRequest.phone_e164 == user.phone_e164)).one()
        self.assertFalse(record.is_verified)
        self.assertEqual(record.failed_attempts, 0)

    def test_admin_still_signs_in_with_password_and_reaches_admin_endpoints(self):
        admin = self._admin()
        login = self.client.post(
            "/api/v1/auth/admin/login", json={"email": admin.email, "password": "correct horse battery"},
        )
        self.assertEqual(login.status_code, 200, login.text)
        overview = self.client.get(
            "/api/v1/admin/overview", headers={"Authorization": f"Bearer {login.json()['access_token']}"},
        )
        self.assertEqual(overview.status_code, 200, overview.text)

    def test_email_only_admin_gets_a_phone_no_one_can_receive_codes_on(self):
        from app.admin_cli import provision_admin
        from app.schemas.auth import INDIAN_MOBILE_PATTERN

        with patch("app.admin_cli.SessionLocal", sessionmaker(bind=self.connection)):
            provision_admin("Email Admin", email="email-admin@example.com", password="correct horse battery")
        admin = self.db.scalars(select(User).where(User.email == "email-admin@example.com")).one()

        self.assertEqual(admin.role, "admin")
        self.assertNotRegex(admin.phone_e164, INDIAN_MOBILE_PATTERN)
        self.assertLessEqual(len(admin.phone_e164), 20)
        self.assertEqual(self._request_code(admin.phone_e164).status_code, 422)

    def test_registration_rejects_account_created_after_initial_check(self):
        phone = "+919821234573"
        challenge = OtpRequest(
            phone_e164=phone,
            otp_code=_otp_digest(phone, DEV_OTP_CODE),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
            is_verified=True,
        )
        self.db.add_all([User(phone_e164=phone, full_name="Existing Patient", role="patient"), challenge])
        self.db.flush()

        with patch("app.api.v1.endpoints.auth.get_user_by_phone", return_value=None):
            response = self.client.post("/api/v1/auth/register", json={
                "phone_e164": phone, "full_name": "Concurrent Signup", "role": "agent",
                "registration_token": create_registration_token(phone, challenge),
            })
        self.assertEqual(response.status_code, 409, response.text)

    def test_existing_agent_can_sign_in_with_verified_otp(self):
        user = User(
            phone_e164="+919821110021",
            full_name="Existing Agent",
            role="agent",
        )
        self.db.add(user)
        self.db.flush()
        agent = Agent(user_id=user.id, agent_code="AGT-LOGIN21", status="active")
        self.db.add(agent)
        self.db.commit()

        requested = self.client.post(
            "/api/v1/auth/otp/request",
            json={"phone_e164": user.phone_e164},
        )
        self.assertEqual(requested.status_code, 200)
        verified = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": user.phone_e164, "otp_code": DEV_OTP_CODE},
        )

        self.assertEqual(verified.status_code, 200, verified.text)
        self.assertEqual(verified.json()["user"]["role"], "agent")
        self.assertEqual(verified.json()["user"]["agent_id"], str(agent.id))
        self.assertEqual(verified.json()["user"]["agent_code"], agent.agent_code)

    def test_verified_otp_allows_immediate_retry_after_role_selection_error(self):
        phone = "+919821110022"
        requested = self.client.post(
            "/api/v1/auth/otp/request",
            json={"phone_e164": phone},
        )
        self.assertEqual(requested.status_code, 200)
        verified = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": phone, "otp_code": DEV_OTP_CODE},
        )
        self.assertEqual(verified.json()["status"], "needs_registration")

        retry = self.client.post(
            "/api/v1/auth/otp/request",
            json={"phone_e164": phone},
        )
        self.assertEqual(retry.status_code, 200, retry.text)

    def test_patient_registration_links_existing_lead_by_phone_without_code(self):
        agent_user = User(
            phone_e164="+919821110023",
            full_name="Referring Agent",
            role="agent",
        )
        patient_phone = "+919821110024"
        self.db.add(agent_user)
        self.db.flush()
        agent = Agent(user_id=agent_user.id, agent_code="AGT-LEAD24", status="active")
        branch = Branch(code="LEAD24", name="Test Branch", city="Jaipur")
        self.db.add_all([agent, branch])
        self.db.flush()
        lead = Referral(
            patient_name="New Patient",
            patient_phone_e164=patient_phone,
            referring_agent_id=agent.id,
            preferred_branch_id=branch.id,
            status="consultation_booked",
        )
        self.db.add(lead)
        self.db.commit()

        self.client.post("/api/v1/auth/otp/request", json={"phone_e164": patient_phone})
        verified = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": patient_phone, "otp_code": DEV_OTP_CODE},
        )
        registered = self.client.post(
            "/api/v1/auth/register",
            json={"phone_e164": patient_phone, "full_name": "New Patient", "role": "patient",
                  "registration_token": verified.json()["registration_token"]},
        )

        self.assertEqual(registered.status_code, 200, registered.text)
        self.db.refresh(lead)
        self.assertEqual(lead.patient_user_id, uuid.UUID(registered.json()["user"]["id"]))
        self.assertEqual(lead.referring_agent_id, agent.id)
        self.assertEqual(lead.status, "consultation_booked")
        patient = self.db.get(Patient, uuid.UUID(registered.json()["user"]["patient_id"]))
        self.assertEqual(patient.preferred_branch_id, branch.id)

    def test_referral_lead_validates_branch_and_existing_account_role(self):
        agent_user = User(phone_e164="+919821110031", full_name="Referring Agent", role="agent")
        self.db.add(agent_user)
        self.db.flush()
        self.db.add(Agent(user_id=agent_user.id, agent_code="AGT-LEAD31", status="active"))
        self.db.flush()
        token = issue_access_token(agent_user, self.db)
        self.db.commit()
        headers = {"Authorization": f"Bearer {token}"}
        payload = {
            "patient_name": "Test patient",
            "patient_phone_e164": "+919821110032",
            "service_interest": "Hair care",
        }
        invalid_branch = self.client.post("/api/v1/referrals/lead", headers=headers, json={
            **payload, "preferred_branch_id": str(uuid.uuid4()),
        })
        self.assertEqual(invalid_branch.status_code, 400, invalid_branch.text)
        wrong_role = self.client.post("/api/v1/referrals/lead", headers=headers, json={
            **payload, "patient_phone_e164": agent_user.phone_e164,
        })
        self.assertEqual(wrong_role.status_code, 400, wrong_role.text)

    def test_profile_database_error_does_not_invalidate_session(self):
        user = User(phone_e164="+919821110033", full_name="Existing Agent", role="agent")
        self.db.add(user)
        self.db.flush()
        token = issue_access_token(user, self.db)
        self.db.commit()
        headers = {"Authorization": f"Bearer {token}"}
        database_error = OperationalError("profile lookup", {}, RuntimeError("temporary database error"))
        with patch.object(self.db, "scalar", side_effect=database_error):
            with self.assertRaises(OperationalError):
                self.client.get("/api/v1/auth/me", headers=headers)

    def test_admin_provisioning_rejects_passwords_beyond_login_limit(self):
        from app.admin_cli import provision_admin

        with patch("app.admin_cli.SessionLocal", sessionmaker(bind=self.connection)):
            with self.assertRaisesRegex(ValueError, "128 characters"):
                provision_admin("Test Administrator", email="long-password@example.com", password="a" * 129)

    def test_admin_provisioning_rejects_email_and_phone_from_different_accounts(self):
        from app.admin_cli import provision_admin

        admin = User(phone_e164="+919821110034", full_name="Test Administrator", role="admin", email="admin-34@example.com")
        patient = User(phone_e164="+919821110035", full_name="Test Patient", role="patient")
        self.db.add_all([admin, patient])
        self.db.flush()

        with patch("app.admin_cli.SessionLocal", sessionmaker(bind=self.connection)):
            with self.assertRaisesRegex(ValueError, "different accounts"):
                provision_admin("Test Administrator", email=admin.email, phone_e164=patient.phone_e164)

    def test_patient_registration_cannot_override_locked_agent_attribution(self):
        agent_users = [
            User(phone_e164=f"+91982111002{index}", full_name=f"Agent {index}", role="agent")
            for index in (5, 6)
        ]
        self.db.add_all(agent_users)
        self.db.flush()
        locked_agent = Agent(user_id=agent_users[0].id, agent_code="AGT-LOCKED", status="active")
        other_agent = Agent(user_id=agent_users[1].id, agent_code="AGT-OTHER", status="active")
        self.db.add_all([locked_agent, other_agent])
        self.db.flush()
        patient_phone = "+919821110027"
        lead = Referral(
            patient_name="Locked Patient",
            patient_phone_e164=patient_phone,
            referring_agent_id=locked_agent.id,
            status="registered",
        )
        self.db.add(lead)
        self.db.commit()

        self.client.post("/api/v1/auth/otp/request", json={"phone_e164": patient_phone})
        verified = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": patient_phone, "otp_code": DEV_OTP_CODE},
        )
        registered = self.client.post(
            "/api/v1/auth/register",
            json={
                "phone_e164": patient_phone,
                "full_name": "Locked Patient",
                "role": "patient",
                "referral_code": other_agent.agent_code,
                "registration_token": verified.json()["registration_token"],
            },
        )

        self.assertEqual(registered.status_code, 400)
        self.assertIn("locked to a different agent", registered.json()["detail"])
        self.assertIsNone(self.db.scalar(select(User).where(User.phone_e164 == patient_phone)))

    def test_complete_referral_to_reward_journey_still_works(self):
        from test_journey import test_complete_kezza_journey

        test_complete_kezza_journey(self.client, self.db)

    def test_admin_points_grant_is_server_calculated_and_audited(self):
        admin = User(
            phone_e164="+919824440001",
            full_name="Admin User",
            role="admin",
            is_super_admin=True,
        )
        patient_user = User(
            phone_e164="+919824440002",
            full_name="Reward Patient",
            role="patient",
        )
        self.db.add_all([admin, patient_user])
        self.db.flush()
        patient = Patient(user_id=patient_user.id)
        self.db.add(patient)
        self.db.commit()

        admin_token = issue_access_token(admin, self.db)
        patient_token = issue_access_token(patient_user, self.db)
        self.db.commit()
        admin_headers = {"Authorization": f"Bearer {admin_token}"}
        patient_headers = {"Authorization": f"Bearer {patient_token}"}

        search = self.client.get(
            "/api/v1/admin/patients/search",
            params={"query": "Reward"},
            headers=admin_headers,
        )
        self.assertEqual(search.status_code, 200)
        self.assertEqual(search.json()[0]["patient_id"], str(patient.id))

        grant = self.client.post(
            f"/api/v1/admin/patients/{patient.id}/points",
            headers=admin_headers,
            json={"points": 250, "reason": "Clinic service recovery", "request_id": str(uuid.uuid4())},
        )
        self.assertEqual(grant.status_code, 200, grant.text)
        self.assertEqual(grant.json()["total_points"], 250)
        self.assertEqual(grant.json()["credit_minor_units"], 1_000)

        wallet = self.client.get("/api/v1/wallet/patient", headers=patient_headers)
        self.assertEqual(wallet.status_code, 200)
        self.assertEqual(wallet.json()["total_points"], 250)
        entry = self.db.scalar(
            select(PointsLedger).where(
                PointsLedger.id == uuid.UUID(grant.json()["ledger_id"])
            )
        )
        self.assertIsNotNone(entry)
        self.assertEqual(entry.event_type, "manual_adjustment")
        self.assertEqual(entry.created_by_user_id, admin.id)
        self.assertIn("Clinic service recovery", entry.description)

        denied = self.client.get(
            "/api/v1/admin/patients/search",
            params={"query": "Reward"},
            headers=patient_headers,
        )
        self.assertEqual(denied.status_code, 403)

    def test_admin_role_cannot_be_selected_during_public_registration(self):
        response = self.client.post(
            "/api/v1/auth/register",
            json={
                "phone_e164": "+919825550001",
                "full_name": "Self Appointed Admin",
                "role": "admin",
                "registration_token": "not-a-real-token",
            },
        )
        self.assertEqual(response.status_code, 422)

    def test_commission_tiers_use_eligible_direct_agents(self):
        from app.services.payment_service import _commission_tier

        sponsor_user = User(
            phone_e164="+919100000000",
            full_name="Tier Sponsor",
            is_active=True,
        )
        self.db.add(sponsor_user)
        self.db.flush()
        sponsor = Agent(
            user_id=sponsor_user.id,
            agent_code="TIER-SPONSOR",
            status="active",
        )
        self.db.add(sponsor)
        self.db.flush()

        direct_agents = []
        for index in range(1, 11):
            user = User(
                phone_e164=f"+9192000000{index:02d}",
                full_name=f"Direct Agent {index}",
                is_active=True,
            )
            self.db.add(user)
            self.db.flush()
            direct_agent = Agent(
                user_id=user.id,
                agent_code=f"TIER-DIRECT-{index}",
                sponsor_agent_id=sponsor.id,
                status="inactive",
            )
            self.db.add(direct_agent)
            direct_agents.append(direct_agent)

        self.db.add_all(
            [
                CommissionTier(
                    name="Base (1%)",
                    min_eligible_direct_agents=0,
                    commission_percent=Decimal("1.0000"),
                    is_active=True,
                ),
                CommissionTier(
                    name="Growth (2%)",
                    min_eligible_direct_agents=4,
                    commission_percent=Decimal("2.0000"),
                    is_active=True,
                ),
                CommissionTier(
                    name="Network (3%)",
                    min_eligible_direct_agents=10,
                    commission_percent=Decimal("3.0000"),
                    is_active=True,
                ),
            ]
        )
        self.db.flush()

        self.assertEqual(
            _commission_tier(sponsor.id, self.db),
            ("Base (1%)", Decimal("1.0000"), 0),
        )
        for direct_agent in direct_agents[:3]:
            direct_agent.status = "active"
        self.db.flush()
        self.assertEqual(_commission_tier(sponsor.id, self.db)[1:], (Decimal("1.0000"), 3))

        direct_agents[3].status = "active"
        self.db.flush()
        self.assertEqual(_commission_tier(sponsor.id, self.db)[1:], (Decimal("2.0000"), 4))

        for direct_agent in direct_agents[4:9]:
            direct_agent.status = "active"
        self.db.flush()
        self.assertEqual(_commission_tier(sponsor.id, self.db)[1:], (Decimal("2.0000"), 9))

        direct_agents[9].status = "active"
        self.db.flush()
        self.assertEqual(_commission_tier(sponsor.id, self.db)[1:], (Decimal("3.0000"), 10))

        network_tier = self.db.scalars(
            select(CommissionTier).where(CommissionTier.min_eligible_direct_agents == 10)
        ).one()
        network_tier.commission_percent = Decimal("10.0000")
        self.db.flush()
        self.assertEqual(_commission_tier(sponsor.id, self.db)[1], Decimal("10.0000"))

    def test_commission_tier_rejects_rates_above_ten_percent(self):
        self.db.add(
            CommissionTier(
                name="Invalid tier",
                min_eligible_direct_agents=0,
                commission_percent=Decimal("10.0001"),
                is_active=True,
            )
        )
        with self.assertRaises(IntegrityError):
            self.db.flush()
        self.db.rollback()

    def test_agent_registration_locks_sponsor_attribution(self):
        def register_agent(phone: str, referral_code: str | None = None):
            requested = self.client.post(
                "/api/v1/auth/otp/request",
                json={"phone_e164": phone},
            )
            self.assertEqual(requested.status_code, 200)
            verified = self.client.post(
                "/api/v1/auth/otp/verify",
                json={"phone_e164": phone, "otp_code": DEV_OTP_CODE},
            )
            self.assertEqual(verified.status_code, 200)
            payload = {
                "phone_e164": phone,
                "full_name": "Network Agent",
                "role": "agent",
                "registration_token": verified.json()["registration_token"],
            }
            if referral_code:
                payload["referral_code"] = referral_code
            return self.client.post("/api/v1/auth/register", json=payload)

        sponsor_response = register_agent("+919821110011")
        self.assertEqual(sponsor_response.status_code, 200, sponsor_response.text)
        sponsor_profile = sponsor_response.json()["user"]

        recruit_response = register_agent(
            "+919821110012",
            referral_code=sponsor_profile["agent_code"],
        )
        self.assertEqual(recruit_response.status_code, 200, recruit_response.text)
        recruit_profile = recruit_response.json()["user"]
        recruited_agent = self.db.get(Agent, uuid.UUID(recruit_profile["agent_id"]))

        self.assertIsNotNone(recruited_agent)
        self.assertEqual(
            recruited_agent.sponsor_agent_id,
            uuid.UUID(sponsor_profile["agent_id"]),
        )

        from app.services.payment_service import _commission_tier

        self.assertEqual(
            _commission_tier(uuid.UUID(sponsor_profile["agent_id"]), self.db)[2],
            1,
        )

    def test_inactive_account_cannot_use_an_access_token(self):
        user = User(
            id=uuid.uuid4(),
            phone_e164="+919821234570",
            full_name="Inactive User",
            is_active=False,
        )
        self.db.add(user)
        self.db.commit()
        token = issue_access_token(user, self.db)
        self.db.commit()

        response = self.client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(response.status_code, 401)

        otp_request = self.client.post(
            "/api/v1/auth/otp/request",
            json={"phone_e164": user.phone_e164},
        )
        self.assertEqual(otp_request.status_code, 200)
        otp_login = self.client.post(
            "/api/v1/auth/otp/verify",
            json={"phone_e164": user.phone_e164, "otp_code": DEV_OTP_CODE},
        )
        self.assertEqual(otp_login.status_code, 403)

    def test_jwt_requires_expiration_and_rejects_expired_token(self):
        expired = create_access_token({"sub": str(uuid.uuid4()), "exp": 0})
        with self.assertRaises(ValueError):
            decode_access_token(expired)

        # A correctly signed payload without exp must still fail closed.
        import base64
        import hashlib
        import hmac
        import json

        from app.config import JWT_SECRET

        encode = lambda value: base64.urlsafe_b64encode(value).decode().rstrip("=")
        header = encode(b'{"alg":"HS256","typ":"JWT"}')
        payload = encode(json.dumps({"sub": str(uuid.uuid4())}).encode())
        unsigned = f"{header}.{payload}"
        signature = encode(hmac.new(JWT_SECRET.encode(), unsigned.encode(), hashlib.sha256).digest())
        with self.assertRaises(ValueError):
            decode_access_token(f"{unsigned}.{signature}")

    def test_admin_password_login_lifecycle(self):
        # 1. Create an admin user with hashed password
        password = "AdminSecretPassword123!"
        self.db.add(User(
            phone_e164="+919999000003", full_name="Another Kezza User",
            email="admin@kezza.com", role="patient",
        ))
        self.db.flush()
        admin_user = User(
            phone_e164="+919999000001",
            full_name="Kezza Admin",
            email="admin@kezza.com",
            role="admin",
            password_hash=hash_password(password),
            is_active=True,
        )
        self.db.add(admin_user)
        self.db.commit()

        # 2. Login with correct credentials (case-insensitive email)
        res = self.client.post(
            "/api/v1/auth/admin/login",
            json={"email": "ADMIN@KEZZA.COM", "password": password},
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("access_token", data)
        self.assertEqual(data["user"]["role"], "admin")
        self.assertEqual(data["user"]["email"], "admin@kezza.com")

        # 3. Login with wrong password
        res_bad_pw = self.client.post(
            "/api/v1/auth/admin/login",
            json={"email": "admin@kezza.com", "password": "WrongPassword999"},
        )
        self.assertEqual(res_bad_pw.status_code, 401)

        # 4. Login with non-admin account fails
        agent_user = User(
            phone_e164="+919999000002",
            full_name="Agent User",
            email="agent@kezza.com",
            role="agent",
            password_hash=hash_password(password),
            is_active=True,
        )
        self.db.add(agent_user)
        self.db.commit()

        res_agent = self.client.post(
            "/api/v1/auth/admin/login",
            json={"email": "agent@kezza.com", "password": password},
        )
        self.assertEqual(res_agent.status_code, 401)


if __name__ == "__main__":
    unittest.main()
