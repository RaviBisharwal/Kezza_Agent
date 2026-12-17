import base64
import hashlib
import hmac
import json
import logging
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import IS_PRODUCTION, JWT_SECRET, WEB_ALLOWED_ORIGINS, WEB_SESSION_COOKIE, WEB_SESSION_HEADER
from app.database import get_db
from app.models.access_session import AccessSession
from app.models.user import User

logger = logging.getLogger(__name__)
bearer = HTTPBearer(auto_error=False)
_HEADER = {"alg": "HS256", "typ": "at+jwt"}
_ISSUER = "kezza-auth"
_AUDIENCE = "kezza-api"
_LIFETIMES = {"admin": 60 * 60, "agent": 12 * 60 * 60, "patient": 12 * 60 * 60}
_SIGNING_KEY = hmac.digest(JWT_SECRET.encode(), b"kezza-api-access-token-v1", "sha256")
_SEGMENT = re.compile(r"[A-Za-z0-9_-]+", flags=re.ASCII)


def _encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _decode(segment: str) -> bytes:
    if not _SEGMENT.fullmatch(segment):
        raise ValueError("Invalid JWT format")
    decoded = base64.b64decode(segment + "=" * (-len(segment) % 4), altchars=b"-_", validate=True)
    if _encode(decoded) != segment:
        raise ValueError("Invalid JWT encoding")
    return decoded


def create_access_token(payload: dict) -> str:
    now = int(time.time())
    role = payload.get("role", "patient")
    claims = {
        "iss": _ISSUER,
        "aud": _AUDIENCE,
        "sub": payload["sub"],
        "jti": payload.get("jti") or str(uuid4()),
        "role": role,
        "iat": payload.get("iat", now),
        "exp": payload.get("exp", now + _LIFETIMES[role]),
    }
    header = _encode(json.dumps(_HEADER, separators=(",", ":")).encode())
    body = _encode(json.dumps(claims, separators=(",", ":")).encode())
    unsigned = f"{header}.{body}"
    return f"{unsigned}.{_encode(hmac.digest(_SIGNING_KEY, unsigned.encode('ascii'), 'sha256'))}"


def decode_access_token(token: str) -> dict:
    if len(token) > 2048 or token.count(".") != 2 or not token.isascii():
        raise ValueError("Invalid JWT format")
    header, body, signature = token.split(".")
    expected = hmac.digest(_SIGNING_KEY, f"{header}.{body}".encode("ascii"), "sha256")
    if not hmac.compare_digest(_decode(signature), expected):
        raise ValueError("Invalid JWT signature")
    if json.loads(_decode(header)) != _HEADER:
        raise ValueError("Invalid JWT header")

    claims = json.loads(_decode(body))
    if not isinstance(claims, dict) or claims.get("iss") != _ISSUER or claims.get("aud") != _AUDIENCE:
        raise ValueError("Invalid JWT issuer or audience")
    role, issued, expires = claims.get("role"), claims.get("iat"), claims.get("exp")
    now = int(time.time())
    if (
        not isinstance(role, str) or role not in _LIFETIMES
        or type(issued) is not int or type(expires) is not int
        or not issued <= now < expires or expires - issued > _LIFETIMES[role]
    ):
        raise ValueError("Invalid or expired JWT claims")
    for name in ("sub", "jti"):
        claim = claims.get(name)
        if not isinstance(claim, str) or str(UUID(claim)) != claim:
            raise ValueError("Invalid JWT identifier")
    return claims


def issue_access_token(user: User, db: Session) -> str:
    session_id = uuid4()
    now = int(time.time())
    expires = now + _LIFETIMES[user.role]
    db.add(AccessSession(
        id=session_id,
        user_id=user.id,
        expires_at=datetime.fromtimestamp(expires, tz=timezone.utc),
    ))
    db.flush()
    return create_access_token({"sub": str(user.id), "jti": str(session_id), "role": user.role, "iat": now, "exp": expires})


def revoke_user_sessions(db: Session, user_id: UUID) -> None:
    db.execute(delete(AccessSession).where(AccessSession.user_id == user_id))


def is_trusted_web_request(request: Request) -> bool:
    if request.headers.get(WEB_SESSION_HEADER) != "1":
        return False
    origin = request.headers.get("origin")
    if origin is not None:
        return origin in WEB_ALLOWED_ORIGINS
    # Browsers omit Origin on same-origin GET/HEAD. Fetch Metadata still attests to it.
    return request.method in {"GET", "HEAD"} and request.headers.get("sec-fetch-site") == "same-origin"


def _cookie_options() -> dict:
    return {"httponly": True, "secure": IS_PRODUCTION, "samesite": "strict", "path": "/"}


def session_response(request: Request, response: Response, token: str) -> str | None:
    if not is_trusted_web_request(request):
        return token
    lifetime = decode_access_token(token)["exp"] - int(time.time())
    response.set_cookie(WEB_SESSION_COOKIE, token, max_age=lifetime, **_cookie_options())
    return None


def request_token(request: Request, credentials: HTTPAuthorizationCredentials | None) -> str | None:
    if credentials is not None:
        return credentials.credentials
    if "authorization" not in request.headers and is_trusted_web_request(request):
        return request.cookies.get(WEB_SESSION_COOKIE)
    return None


@dataclass(frozen=True)
class SessionIdentity:
    user: User
    session_id: UUID


def resolve_session(token: str, db: Session) -> SessionIdentity | None:
    try:
        payload = decode_access_token(token)
    except ValueError:
        return None
    session_id = UUID(payload["jti"])
    user = db.scalar(
        select(User)
        .join(AccessSession, AccessSession.user_id == User.id)
        .where(
            AccessSession.id == session_id,
            AccessSession.expires_at > datetime.now(timezone.utc),
            User.id == UUID(payload["sub"]),
            User.role == payload["role"],
            User.is_active.is_(True),
        )
    )
    return SessionIdentity(user, session_id) if user else None


def current_session_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    token = request_token(request, credentials)
    if not token:
        raise HTTPException(401, "Authentication token required", headers={"WWW-Authenticate": "Bearer"})
    identity = resolve_session(token, db)
    if identity is None:
        raise HTTPException(401, "Invalid or expired access token", headers={"WWW-Authenticate": "Bearer"})
    return identity.user


def end_session(request: Request, response: Response, credentials: HTTPAuthorizationCredentials | None, db: Session) -> None:
    token = request_token(request, credentials)
    identity = resolve_session(token, db) if token else None
    if identity is not None:
        db.execute(delete(AccessSession).where(AccessSession.id == identity.session_id))
        db.commit()
        logger.info("session_logout user_id=%s", identity.user.id)
    clear_session_cookie(request, response)


def clear_session_cookie(request: Request, response: Response) -> None:
    if is_trusted_web_request(request):
        response.delete_cookie(WEB_SESSION_COOKIE, **_cookie_options())
