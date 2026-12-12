"""Password and authenticator credentials for administrator accounts."""

import base64
import hashlib
import hmac
import secrets
import time
import unicodedata
import uuid
from functools import lru_cache

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import ADMIN_MFA_KEY, APP_ENV, JWT_SECRET
from app.models.user import User
from app.schemas.auth import ADMIN_NEW_PASSWORD_MIN_LENGTH, ADMIN_PASSWORD_MAX_LENGTH

PASSWORD_HASH_ALGO = "pbkdf2_sha256"
PASSWORD_HASH_ROUNDS = 600_000
LEGACY_PASSWORD_HASH_ROUNDS = 260_000
TOTP_INTERVAL_SECONDS = 30
COMMON_PASSWORDS = {
    "administrator123", "adminpassword123", "changeme", "changeme123",
    "defaultpassword", "defaultpassword123", "letmein", "letmein123",
    "password", "password123", "password123456789", "password1234567890",
    "qwerty123456789", "123456789012345", "1234567890123456",
}


def get_admin_for_update(email: str, db: Session) -> User | None:
    users = db.scalars(
        select(User)
        .where(User.role == "admin", func.lower(User.email) == email)
        .limit(2)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    return users[0] if len(users) == 1 else None


def validate_new_admin_password(password: str, email: str | None) -> None:
    if not ADMIN_NEW_PASSWORD_MIN_LENGTH <= len(password) <= ADMIN_PASSWORD_MAX_LENGTH:
        raise ValueError(
            f"Password must contain {ADMIN_NEW_PASSWORD_MIN_LENGTH} to {ADMIN_PASSWORD_MAX_LENGTH} characters"
        )
    folded_password = unicodedata.normalize("NFKC", password).casefold()
    compact_password = "".join(character for character in folded_password if character.isalnum())
    repeated = any(
        len(folded_password) % width == 0
        and folded_password == folded_password[:width] * (len(folded_password) // width)
        for width in range(1, 5)
    )
    if (
        not folded_password.strip()
        or repeated
        or compact_password in COMMON_PASSWORDS
        or (email and folded_password.strip() == email.casefold())
    ):
        raise ValueError("Choose a unique password or passphrase that is difficult to guess")


def _encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _decode(data: str) -> bytes:
    return base64.b64decode(data + "=" * (-len(data) % 4), altchars=b"-_", validate=True)


def hash_password(password: str) -> str:
    """Use a fresh 128-bit salt for each PBKDF2-HMAC-SHA256 password hash."""
    salt = secrets.token_bytes(16)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PASSWORD_HASH_ROUNDS)
    return f"{PASSWORD_HASH_ALGO}${PASSWORD_HASH_ROUNDS}${_encode(salt)}${_encode(derived)}"


def verify_password(plain_password: str, stored_hash: str) -> bool:
    try:
        algorithm, rounds, encoded_salt, encoded_hash = stored_hash.split("$")
        if algorithm != PASSWORD_HASH_ALGO or rounds not in {
            str(LEGACY_PASSWORD_HASH_ROUNDS), str(PASSWORD_HASH_ROUNDS),
        }:
            return False
        salt = _decode(encoded_salt)
        expected = _decode(encoded_hash)
        if len(salt) != 16 or len(expected) != 32:
            return False
        computed = hashlib.pbkdf2_hmac("sha256", plain_password.encode("utf-8"), salt, int(rounds))
        return hmac.compare_digest(computed, expected)
    except (ValueError, TypeError):
        return False


def password_needs_upgrade(stored_hash: str) -> bool:
    return not stored_hash.startswith(f"{PASSWORD_HASH_ALGO}${PASSWORD_HASH_ROUNDS}$")


# Unknown and unavailable accounts still perform the same password calculation.
DUMMY_PASSWORD_HASH = f"{PASSWORD_HASH_ALGO}${PASSWORD_HASH_ROUNDS}${_encode(bytes(16))}${_encode(bytes(32))}"


def new_totp_secret() -> bytes:
    return secrets.token_bytes(20)


def _associated_data(user_id: uuid.UUID) -> bytes:
    return b"kezza-admin-totp-v1\0" + user_id.bytes


@lru_cache(maxsize=1)
def _mfa_cipher() -> AESGCM:
    if ADMIN_MFA_KEY:
        raw_key = _decode(ADMIN_MFA_KEY)
    elif APP_ENV in {"development", "test"}:
        raw_key = hashlib.sha256(b"kezza-local-admin-mfa\0" + JWT_SECRET.encode("utf-8")).digest()
    else:
        raise RuntimeError("ADMIN_MFA_KEY must be configured for administrator MFA")
    if len(raw_key) != 32:
        raise RuntimeError("ADMIN_MFA_KEY must decode to 32 bytes")
    return AESGCM(raw_key)


def encrypt_totp_secret(user_id: uuid.UUID, secret: bytes) -> str:
    nonce = secrets.token_bytes(12)
    return _encode(nonce + _mfa_cipher().encrypt(nonce, secret, _associated_data(user_id)))


def find_totp_step(secret: bytes, code: str, *, now: float | None = None) -> int | None:
    """Use a 30-second authenticator window with at most one step of clock skew."""
    if not (code.isascii() and code.isdigit() and len(code) == 6):
        return None
    current_step = int(time.time() if now is None else now) // TOTP_INTERVAL_SECONDS
    for step in (current_step, current_step - 1, current_step + 1):
        if step < 0:
            continue
        digest = hmac.digest(secret, step.to_bytes(8, "big"), "sha1")
        offset = digest[-1] & 0x0F
        value = int.from_bytes(digest[offset:offset + 4], "big") & 0x7FFFFFFF
        if hmac.compare_digest(f"{value % 1_000_000:06d}", code):
            return step
    return None


def match_admin_totp(user: User, code: str, *, now: float) -> int | None:
    if not user.admin_totp_secret:
        return None
    try:
        encrypted = _decode(user.admin_totp_secret)
        secret = _mfa_cipher().decrypt(encrypted[:12], encrypted[12:], _associated_data(user.id))
    except (InvalidTag, ValueError):
        return None
    step = find_totp_step(secret, code, now=now)
    if step is not None and (user.admin_totp_last_step is None or step > user.admin_totp_last_step):
        return step
    return None
