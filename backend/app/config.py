import base64
import binascii
import os
import re
import secrets
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
custom_env = os.getenv("KEZZA_BACKEND_ENV")
if custom_env:
    env_file = Path(custom_env).expanduser()
    if not env_file.is_file():
        raise RuntimeError("The KEZZA_BACKEND_ENV file does not exist.")
    load_dotenv(env_file)
else:
    load_dotenv(BACKEND_DIR / ".env")
    load_dotenv(BACKEND_DIR.parent / ".env")

# Default closed: production behavior is used unless local/test mode is explicit.
APP_ENV = os.getenv("APP_ENV", "production").strip().lower()
if APP_ENV not in {"development", "test", "production"}:
    raise RuntimeError("APP_ENV must be development, test, or production")
IS_PRODUCTION = APP_ENV == "production"
_agent_registration = os.getenv("ALLOW_PUBLIC_AGENT_REGISTRATION", "false" if IS_PRODUCTION else "true").strip().lower()
if _agent_registration not in {"true", "false"}:
    raise RuntimeError("ALLOW_PUBLIC_AGENT_REGISTRATION must be true or false")
ALLOW_PUBLIC_AGENT_REGISTRATION = _agent_registration == "true"

JWT_SECRET = os.getenv("JWT_SECRET")
if not JWT_SECRET:
    if APP_ENV in {"development", "test"}:
        JWT_SECRET = secrets.token_urlsafe(48)
    else:
        raise RuntimeError("JWT_SECRET must be configured outside development and test environments")

DEV_OTP_CODE = os.getenv("DEV_OTP_CODE", "123456")
PAYMENT_VERIFICATION_API_KEY = os.getenv("PAYMENT_VERIFICATION_API_KEY")
ADMIN_MFA_KEY = os.getenv("ADMIN_MFA_KEY", "").strip()


def _csv_setting(name: str, default: str = "") -> tuple[str, ...]:
    return tuple(dict.fromkeys(value.strip() for value in os.getenv(name, default).split(",") if value.strip()))


WEB_ALLOWED_ORIGINS = _csv_setting(
    "WEB_ALLOWED_ORIGINS",
    "http://localhost:8081,http://127.0.0.1:8081" if not IS_PRODUCTION else "",
)
API_ALLOWED_HOSTS = _csv_setting("API_ALLOWED_HOSTS")
# The app's web address. Partner QR codes and links open it, so phones must be able to reach it.
APP_PUBLIC_URL = os.getenv("APP_PUBLIC_URL", "").strip()
WEB_SESSION_HEADER = "X-Kezza-Web"
WEB_SESSION_COOKIE = "__Host-kezza-session" if IS_PRODUCTION else "kezza-dev-session"


def validate_http_settings() -> None:
    for origin in WEB_ALLOWED_ORIGINS:
        parsed = urlsplit(origin)
        if (
            parsed.scheme not in ({"https"} if IS_PRODUCTION else {"http", "https"})
            or not parsed.hostname
            or parsed.username is not None
            or not re.fullmatch(r"[a-z0-9.\-:\[\]]+", parsed.netloc)
            or origin != f"{parsed.scheme}://{parsed.netloc}"
        ):
            raise RuntimeError("WEB_ALLOWED_ORIGINS must contain exact origins without paths (HTTPS in production)")
        _ = parsed.port  # Reject an invalid port during startup.
    if APP_PUBLIC_URL and APP_PUBLIC_URL not in WEB_ALLOWED_ORIGINS:
        raise RuntimeError("APP_PUBLIC_URL must be one of WEB_ALLOWED_ORIGINS, or sign-in fails on the page it opens")
    if not IS_PRODUCTION:
        return
    if not API_ALLOWED_HOSTS or any(not re.fullmatch(r"[a-zA-Z0-9.-]+", host) for host in API_ALLOWED_HOSTS):
        raise RuntimeError("API_ALLOWED_HOSTS must contain exact API hostnames in production")
    try:
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}=?", ADMIN_MFA_KEY):
            raise ValueError
        decoded_key = base64.b64decode(ADMIN_MFA_KEY.rstrip("=") + "=", altchars=b"-_", validate=True)
        if len(decoded_key) != 32 or ADMIN_MFA_KEY.rstrip("=") == JWT_SECRET.rstrip("="):
            raise ValueError
    except (ValueError, binascii.Error):
        raise RuntimeError("ADMIN_MFA_KEY must be an independent URL-safe base64 encoded 32-byte key in production") from None

if APP_ENV in {"development", "test"} and (
    len(DEV_OTP_CODE) != 6 or not DEV_OTP_CODE.isdigit()
):
    raise RuntimeError("DEV_OTP_CODE must contain exactly six digits")

if APP_ENV not in {"development", "test"} and PAYMENT_VERIFICATION_API_KEY:
    if len(PAYMENT_VERIFICATION_API_KEY) < 32:
        raise RuntimeError("PAYMENT_VERIFICATION_API_KEY must be at least 32 characters")
    if PAYMENT_VERIFICATION_API_KEY == JWT_SECRET:
        raise RuntimeError("Use independent JWT and payment verification credentials")

if APP_ENV not in {"development", "test"} and len(JWT_SECRET) < 32:
    raise RuntimeError("JWT_SECRET must be at least 32 characters")

# How verification codes are delivered:
#   "dev"   - nothing is sent; every code is DEV_OTP_CODE. Development and test only.
#   "msg91" - a random code is sent by SMS through MSG91.
#   ""      - not configured. Code requests fail with 503 (the default in production).
SMS_PROVIDER = os.getenv("SMS_PROVIDER", "").strip().lower()
MSG91_AUTH_KEY = os.getenv("MSG91_AUTH_KEY", "").strip()
MSG91_TEMPLATE_ID = os.getenv("MSG91_TEMPLATE_ID", "").strip()

if SMS_PROVIDER not in {"", "dev", "msg91"}:
    raise RuntimeError("SMS_PROVIDER must be 'msg91', 'dev', or unset")
if APP_ENV == "test":
    # Tests never send a real SMS, whatever a developer's local .env contains.
    SMS_PROVIDER = "dev"
elif APP_ENV == "development" and not SMS_PROVIDER:
    SMS_PROVIDER = "dev"
if SMS_PROVIDER == "dev" and APP_ENV not in {"development", "test"}:
    raise RuntimeError("SMS_PROVIDER=dev uses a fixed code and is only allowed in development and test")
if SMS_PROVIDER == "msg91" and not (MSG91_AUTH_KEY and MSG91_TEMPLATE_ID):
    raise RuntimeError("SMS_PROVIDER=msg91 needs MSG91_AUTH_KEY and MSG91_TEMPLATE_ID")
