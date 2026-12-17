import base64
import hashlib
import hmac
import json
import logging
import math
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.config import ALLOW_PUBLIC_AGENT_REGISTRATION, APP_ENV, DEV_OTP_CODE, JWT_SECRET
from app.models.agent import Agent
from app.models.otp import OtpRequest
from app.models.patient import Patient
from app.models.patient_invitation import PatientInvitationSignup
from app.models.referral import Referral
from app.models.user import User
from app.services.admin_credentials import (
    DUMMY_PASSWORD_HASH,
    get_admin_for_update,
    hash_password as hash_password,
    match_admin_totp,
    password_needs_upgrade,
    verify_password as verify_password,
)
from app.services.payment_service import attach_referral_treatments
from app.services.patient_invitation import resolve_patient_inviter
from app.services.referral_lock import lock_referral_phone
from app.services.session_service import (
    create_access_token as create_access_token,
    current_session_user,
    decode_access_token as decode_access_token,
    issue_access_token,
)
from app.services.sms import SmsDeliveryError, get_otp_sender

logger = logging.getLogger(__name__)

OTP_LIFETIME = timedelta(minutes=10)
OTP_RESEND_COOLDOWN = timedelta(seconds=60)
OTP_REQUEST_WINDOW = timedelta(minutes=15)
OTP_MAX_REQUESTS_PER_WINDOW = 5
OTP_MAX_FAILED_ATTEMPTS = 5
ADMIN_LOCKOUT_THRESHOLD = 5
ADMIN_LOCKOUT_WINDOW = timedelta(minutes=15)
ADMIN_LOCKOUT_DURATION = timedelta(minutes=15)


class AdminCredentialsRejected(ValueError):
    pass


class PublicAgentRegistrationDisabled(ValueError):
    pass


class OtpRequestRateLimited(Exception):
    def __init__(self, retry_after_seconds: int):
        super().__init__("Too many verification codes requested. Please try again shortly.")
        self.retry_after_seconds = max(1, retry_after_seconds)


class OtpAttemptsExceeded(Exception):
    """The current challenge has used all of its wrong-code attempts."""

    def __init__(self):
        super().__init__("Too many incorrect verification codes. Request a new code and try again.")


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("utf-8").rstrip("=")


def _b64url_decode(s: str) -> bytes:
    padding = "=" * ((4 - len(s) % 4) % 4)
    return base64.b64decode(
        (s + padding).encode("ascii"),
        altchars=b"-_",
        validate=True,
    )


def _otp_digest(phone_e164: str, code: str, challenge_id: uuid.UUID | None = None) -> str:
    """Calculate the keyed digest, including support for challenges issued before the migration."""
    key = hashlib.sha256(b"kezza-otp-storage\0" + JWT_SECRET.encode("utf-8")).digest()
    message = f"{phone_e164}\0{code}".encode("utf-8")
    if challenge_id is None:
        return _b64url_encode(hmac.digest(key, message, "sha256"))[:10]
    return _b64url_encode(hmac.digest(key, challenge_id.bytes + message, "sha256"))


def _security_account_tag(account: str) -> str:
    message = f"kezza-auth-event\0{account}".encode("utf-8")
    return hmac.digest(JWT_SECRET.encode("utf-8"), message, "sha256").hex()[:24]


def _as_utc(value: datetime) -> datetime:
    # SQLite drops timezone information for DateTime(timezone=True) values.
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def lock_otp_phone(phone_e164: str, db: Session) -> None:
    """Serialize challenge issuance, consumption, and registration across workers."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
            {"lock_key": f"kezza:otp:{phone_e164}"},
        )

def _new_otp_code() -> str:
    # Six digits with no leading zero, so no SMS gateway can shorten the code by
    # reading it as a number. That costs about 0.05 bits against five guesses.
    return str(secrets.randbelow(900_000) + 100_000)


def request_otp(phone_e164: str, db: Session) -> str | None:
    """
    Creates an OTP challenge for the phone number and delivers the code.

    With an SMS provider configured, a random code is sent to the phone and None is
    returned, so the code never leaves the server. In development without a
    provider nothing is sent, every code is DEV_OTP_CODE, and it is returned so
    the app can show it. Raises SmsNotConfigured (a RuntimeError) when production
    has no provider, and SmsDeliveryError when the SMS could not be sent.
    """
    lock_otp_phone(phone_e164, db)
    # Challenge issuance and verification take the same phone lock before
    # locking user or challenge rows.
    user = get_user_by_phone(phone_e164, db, for_update=True)
    if user and user.role == "admin":
        return None

    sender = get_otp_sender()

    now = datetime.now(timezone.utc)
    request_times = list(db.execute(
        select(OtpRequest.created_at, OtpRequest.is_verified, OtpRequest.failed_attempts)
        .where(
            OtpRequest.phone_e164 == phone_e164,
            OtpRequest.created_at >= now - OTP_REQUEST_WINDOW,
        )
        .order_by(OtpRequest.created_at.asc(), OtpRequest.expires_at.asc(), OtpRequest.id.asc())
    ))
    if request_times:
        most_recent, was_verified, failed_attempts = request_times[-1]
        cooldown_remaining = 0
        # A code that was already used, or locked out by wrong guesses, cannot be
        # retried, so replacing it needs no wait. The window cap below still applies.
        if not was_verified and failed_attempts < OTP_MAX_FAILED_ATTEMPTS:
            cooldown_remaining = math.ceil(
                (_as_utc(most_recent) + OTP_RESEND_COOLDOWN - now).total_seconds()
            )
        if cooldown_remaining > 0:
            logger.info("event=otp_resend_limited account=%s", _security_account_tag(phone_e164))
            raise OtpRequestRateLimited(cooldown_remaining)
        if len(request_times) >= OTP_MAX_REQUESTS_PER_WINDOW:
            window_remaining = math.ceil(
                (_as_utc(request_times[0].created_at) + OTP_REQUEST_WINDOW - now).total_seconds()
            )
            logger.warning("event=otp_request_limit account=%s", _security_account_tag(phone_e164))
            raise OtpRequestRateLimited(window_remaining)

    code = DEV_OTP_CODE if sender is None else _new_otp_code()
    expires_at = now + OTP_LIFETIME

    challenge_id = uuid.uuid4()
    otp_record = OtpRequest(
        id=challenge_id,
        phone_e164=phone_e164,
        otp_code=_otp_digest(phone_e164, code, challenge_id),
        expires_at=expires_at,
        created_at=now,
        is_verified=False,
    )
    db.add(otp_record)
    db.commit()
    if sender is None:
        return code

    # The challenge is saved first, so a code that arrives quickly can already be
    # checked. If nothing was sent, drop it: it must not use up the person's
    # request allowance or make them wait before trying again.
    try:
        sender.send_otp(phone_e164, code)
    except SmsDeliveryError as error:
        logger.warning("Could not send a verification code: %s", error)
        try:
            db.delete(otp_record)
            db.commit()
        except SQLAlchemyError:
            db.rollback()
            logger.exception("Could not remove an undelivered verification challenge.")
        raise
    return None


def verify_otp_code(phone_e164: str, otp_code: str, db: Session) -> bool:
    """Return whether the code is correct. See verify_otp_challenge for the rules."""
    return verify_otp_challenge(phone_e164, otp_code, db) is not None


def verify_otp_challenge(
    phone_e164: str, otp_code: str, db: Session, *, commit_success: bool = True
) -> OtpRequest | None:
    """
    Verifies the OTP code for the given phone number and returns the challenge it
    consumed, or None when the code is wrong, used, or expired.
    The fixed development code is only valid against a fresh request record.

    A challenge accepts OTP_MAX_FAILED_ATTEMPTS wrong codes. After that it
    rejects every code, including the correct one, and raises OtpAttemptsExceeded
    so a six-digit code cannot be brute-forced within its lifetime.
    """
    lock_otp_phone(phone_e164, db)
    # FOR UPDATE makes concurrent guesses against one challenge take turns, so
    # the failed_attempts increment below cannot be lost to a race.
    stmt = (
        select(OtpRequest)
        .where(
            OtpRequest.phone_e164 == phone_e164,
        )
        .order_by(OtpRequest.created_at.desc(), OtpRequest.expires_at.desc(), OtpRequest.id.desc())
        .limit(1)
        .with_for_update()
    )
    record = db.scalars(stmt).first()
    if (
        record is None
        or record.is_verified
        or _as_utc(record.expires_at) <= datetime.now(timezone.utc)
    ):
        return None
    if record.failed_attempts >= OTP_MAX_FAILED_ATTEMPTS:
        raise OtpAttemptsExceeded()

    challenge_id = None if len(record.otp_code) == 10 else record.id
    if hmac.compare_digest(record.otp_code, _otp_digest(phone_e164, otp_code, challenge_id)):
        record.is_verified = True
        if commit_success:
            db.commit()
        return record

    record.failed_attempts += 1
    db.commit()
    if record.failed_attempts >= OTP_MAX_FAILED_ATTEMPTS:
        logger.warning("event=otp_challenge_locked account=%s", _security_account_tag(phone_e164))
        raise OtpAttemptsExceeded()
    logger.info("event=otp_code_rejected account=%s", _security_account_tag(phone_e164))
    return None


def _latest_challenge(phone_e164: str, db: Session) -> OtpRequest | None:
    stmt = (
        select(OtpRequest)
        .where(OtpRequest.phone_e164 == phone_e164)
        .order_by(OtpRequest.created_at.desc(), OtpRequest.expires_at.desc(), OtpRequest.id.desc())
        .limit(1)
    )
    return db.scalars(stmt).first()


def has_verified_otp(phone_e164: str, db: Session) -> bool:
    """Only the latest challenge can authorize registration."""
    record = _latest_challenge(phone_e164, db)
    return bool(
        record
        and record.is_verified
        and _as_utc(record.expires_at) > datetime.now(timezone.utc)
    )


def _registration_signature(body: str) -> str:
    # A key of its own, so a registration token can never pass as an access token.
    key = hashlib.sha256(b"kezza-registration-token\0" + JWT_SECRET.encode("utf-8")).digest()
    return _b64url_encode(hmac.new(key, body.encode("ascii"), hashlib.sha256).digest())


def create_registration_token(phone_e164: str, challenge: OtpRequest) -> str:
    """Proof, handed only to whoever verified the code, that this phone may register.

    It is bound to one phone and one challenge, and dies with that challenge.
    """
    claims = {
        "phone": phone_e164,
        "challenge": str(challenge.id),
        "exp": int(_as_utc(challenge.expires_at).timestamp()),
    }
    body = _b64url_encode(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    return f"{body}.{_registration_signature(body)}"


def has_registration_proof(phone_e164: str, token: str, db: Session) -> bool:
    """True only for a genuine token issued for the phone's latest, still-valid verified challenge.

    A verified challenge alone is not enough: anyone who knows the number could
    otherwise register it in the window after the real owner verified.
    """
    try:
        body, signature = token.split(".")
        if not hmac.compare_digest(signature.encode("utf-8"), _registration_signature(body).encode("utf-8")):
            return False
        claims = json.loads(_b64url_decode(body))
        if not isinstance(claims, dict):
            return False
        expires_at = claims["exp"]
        if (
            claims["phone"] != phone_e164
            or isinstance(expires_at, bool)
            or not isinstance(expires_at, (int, float))
            or expires_at <= time.time()
        ):
            return False
        challenge_id = claims["challenge"]
    except (ValueError, KeyError, TypeError):
        return False

    record = _latest_challenge(phone_e164, db)
    return bool(
        record
        and record.is_verified
        and str(record.id) == challenge_id
        and _as_utc(record.expires_at) > datetime.now(timezone.utc)
    )


def get_user_by_phone(phone_e164: str, db: Session, *, for_update: bool = False) -> User | None:
    query = select(User).where(User.phone_e164 == phone_e164)
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    return db.scalar(query)


def build_user_profile(user: User, db: Session) -> dict:
    """
    Determines whether the user is an agent or patient and returns full profile.
    """
    agent = db.scalars(select(Agent).where(Agent.user_id == user.id)).first()
    patient = db.scalars(select(Patient).where(Patient.user_id == user.id)).first()

    role = user.role
    agent_code = agent.agent_code if agent else None

    return {
        "id": str(user.id),
        "phone_e164": user.phone_e164,
        "full_name": user.full_name,
        "email": user.email,
        "role": role,
        "agent_code": agent_code,
        "patient_id": str(patient.id) if patient else None,
        "agent_id": str(agent.id) if agent else None,
        "is_active": user.is_active,
    }


def _partner_by_code(referral_code: str, db: Session) -> Agent:
    """The partner a code belongs to. The code of a deleted account no longer works."""
    partner = db.scalar(
        select(Agent).join(User, User.id == Agent.user_id)
        .where(Agent.agent_code == referral_code.strip().upper(), User.is_active.is_(True))
    )
    if partner is None:
        raise ValueError("Referral code is invalid")
    return partner


def add_agent_profile(user: User, db: Session, *, referral_code: str | None = None) -> Agent:
    sponsor_id = _partner_by_code(referral_code, db).id if referral_code else None
    agent = Agent(
        user_id=user.id,
        agent_code=f"AGT-{secrets.token_hex(3).upper()}",
        sponsor_agent_id=sponsor_id,
        status="active",
    )
    db.add(agent)
    return agent


def register_user(
    phone_e164: str,
    full_name: str,
    role: str,
    email: str | None,
    referral_code: str | None,
    db: Session,
    *,
    patient_invitation_code: uuid.UUID | None = None,
) -> tuple[str, dict]:
    """
    Registers a new user as Patient or Agent.
    Patient attribution comes from the referral code or an existing phone-matched lead.
    """
    if role not in {"agent", "patient"}:
        raise ValueError("This role cannot be registered publicly")
    if role == "agent" and not ALLOW_PUBLIC_AGENT_REGISTRATION:
        raise PublicAgentRegistrationDisabled("Agent registration requires approval from Kezza support")
    if patient_invitation_code is not None and role != "patient":
        raise ValueError("Patient invitations are only valid for patient accounts")

    lock_referral_phone(db, phone_e164)

    # Always insert the account so concurrent registration requests are
    # resolved by the unique phone constraint before creating either profile.
    user = User(phone_e164=phone_e164, full_name=full_name, email=email, role=role, is_active=True)
    db.add(user)
    db.flush()

    if role == "agent":
        add_agent_profile(user, db, referral_code=referral_code)
    else:
        inviter_id = resolve_patient_inviter(db, patient_invitation_code) if patient_invitation_code else None
        # Lock attribution to an existing phone-matched lead when one exists.
        existing_ref = db.scalars(
            select(Referral)
            .where(Referral.patient_phone_e164 == phone_e164)
            .order_by(Referral.created_at.asc(), Referral.id.asc())
            .with_for_update()
        ).first()
        referring_agent = _partner_by_code(referral_code, db) if referral_code else None

        if existing_ref:
            if existing_ref.patient_user_id not in (None, user.id):
                raise ValueError("Referral attribution is already linked to another account")
            if (
                referring_agent
                and existing_ref.referring_agent_id != referring_agent.id
            ):
                raise ValueError("Another partner already referred this mobile number. Remove the referral code to continue.")
            existing_ref.patient_user_id = user.id
        elif referring_agent:
            db.add(
                Referral(
                    patient_user_id=user.id,
                    patient_name=full_name,
                    patient_phone_e164=phone_e164,
                    referring_agent_id=referring_agent.id,
                    status="registered",
                )
            )
        patient = Patient(
            user_id=user.id,
            preferred_branch_id=existing_ref.preferred_branch_id if existing_ref else None,
        )
        db.add(patient)
        if inviter_id is not None or existing_ref is not None:
            db.flush()
        if inviter_id is not None:
            db.add(PatientInvitationSignup(patient_id=patient.id, inviter_patient_id=inviter_id))
        if existing_ref is not None:
            attach_referral_treatments(existing_ref, patient, db)

    db.flush()
    profile = build_user_profile(user, db)
    token = issue_access_token(user, db)
    db.commit()
    return token, profile


def get_current_user(
    user: User = Depends(current_session_user),
    db: Session = Depends(get_db),
) -> dict:
    return build_user_profile(user, db)


def get_current_admin(
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Require a provisioned, active administrator account."""
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required",
        )
    return current_user


def clear_admin_lockout(user: User) -> None:
    user.admin_failed_attempts = 0
    user.admin_failed_since = None
    user.admin_locked_until = None


def _record_admin_login_failure(user: User, now: datetime, db: Session) -> bool:
    if (
        user.admin_failed_since is None
        or _as_utc(user.admin_failed_since) + ADMIN_LOCKOUT_WINDOW <= now
        or user.admin_locked_until is not None
    ):
        clear_admin_lockout(user)
        user.admin_failed_since = now
    user.admin_failed_attempts += 1
    locked = user.admin_failed_attempts >= ADMIN_LOCKOUT_THRESHOLD
    if locked:
        user.admin_locked_until = now + ADMIN_LOCKOUT_DURATION
    db.commit()
    return locked


def authenticate_admin(
    email: str,
    password: str,
    db: Session,
    *,
    totp_code: str | None = None,
) -> tuple[str, dict]:
    """Verify administrator credentials and issue a session under the account row lock."""
    cleaned_email = email.strip().lower()
    account = _security_account_tag(cleaned_email)
    user = get_admin_for_update(cleaned_email, db)
    now = datetime.now(timezone.utc)
    rejected = AdminCredentialsRejected("Invalid administrator email, password, or authenticator code")
    if user is None or not user.is_active or not user.password_hash:
        verify_password(password, DUMMY_PASSWORD_HASH)
        logger.info("event=admin_login_rejected account=%s", account)
        raise rejected
    if user.admin_locked_until is not None and _as_utc(user.admin_locked_until) > now:
        verify_password(password, DUMMY_PASSWORD_HASH)
        logger.info("event=admin_login_locked account=%s", account)
        raise rejected

    password_valid = verify_password(password, user.password_hash)
    mfa_required = APP_ENV not in {"development", "test"} or bool(user.admin_totp_secret)
    totp_step = (
        match_admin_totp(user, totp_code, now=now.timestamp())
        if password_valid and mfa_required and totp_code else None
    )
    if not password_valid or (mfa_required and totp_step is None):
        if _record_admin_login_failure(user, now, db):
            logger.warning("event=admin_account_locked account=%s", account)
        else:
            logger.info("event=admin_login_rejected account=%s", account)
        raise rejected

    clear_admin_lockout(user)
    if totp_step is not None:
        user.admin_totp_last_step = totp_step
    if password_needs_upgrade(user.password_hash):
        user.password_hash = hash_password(password)
    profile = build_user_profile(user, db)
    token = issue_access_token(user, db)
    db.commit()
    logger.info("event=admin_login_success account=%s", account)
    return token, profile
