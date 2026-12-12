from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.http_security import ApiRateLimit
from app.models.access_session import AccessSession
from app.models.user import User
from app.services import session_service
from app.services.auth_service import hash_password


def make_admin(db_session):
    user = User(
        full_name="Test administrator",
        phone_e164="+919821000081",
        email="admin@example.com",
        role="admin",
        password_hash=hash_password("Sample-password-only-for-test-123"),
    )
    db_session.add(user)
    db_session.commit()
    return user


def test_logout_revokes_only_the_selected_bearer_session(client, db_session):
    user = make_admin(db_session)
    first = session_service.issue_access_token(user, db_session)
    second = session_service.issue_access_token(user, db_session)
    db_session.commit()
    first_headers = {"Authorization": f"Bearer {first}"}
    second_headers = {"Authorization": f"Bearer {second}"}
    claims = session_service.decode_access_token(first)
    assert claims["exp"] - claims["iat"] == 3600
    assert "email" not in claims and "phone" not in claims
    assert first != second

    assert client.get("/api/v1/auth/me", headers=first_headers).status_code == 200
    assert client.post("/api/v1/auth/logout", headers=first_headers).status_code == 204
    assert client.post("/api/v1/auth/logout", headers=first_headers).status_code == 204
    assert client.get("/api/v1/auth/me", headers=first_headers).status_code == 401
    assert client.get("/api/v1/auth/me", headers=second_headers).status_code == 200


def test_session_requires_current_role_and_unexpired_db_record(client, db_session):
    user = make_admin(db_session)
    token = session_service.issue_access_token(user, db_session)
    record = db_session.scalar(select(AccessSession).where(AccessSession.user_id == user.id))
    assert record is not None
    expiry = record.expires_at
    record.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    db_session.commit()
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401

    record.expires_at = expiry
    user.role = "patient"
    db_session.commit()
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401


def test_web_cookie_transport_and_origin_requirements(client, db_session, monkeypatch):
    make_admin(db_session)
    monkeypatch.setattr(session_service, "IS_PRODUCTION", True)
    monkeypatch.setattr(session_service, "WEB_SESSION_COOKIE", "__Host-kezza-session")
    base = "https://testserver/api/v1/auth"
    allowed_headers = {"X-Kezza-Web": "1", "Origin": "http://localhost:8081"}
    response = client.post(f"{base}/admin/login", headers=allowed_headers, json={
        "email": "admin@example.com",
        "password": "Sample-password-only-for-test-123",
    })
    assert response.status_code == 200, response.text
    assert response.json()["access_token"] is None
    cookie = response.headers["set-cookie"]
    assert cookie.startswith("__Host-kezza-session=")
    assert all(flag in cookie for flag in ("HttpOnly", "Secure", "SameSite=strict", "Path=/"))
    assert "Domain=" not in cookie

    safe_same_origin = {"X-Kezza-Web": "1", "Sec-Fetch-Site": "same-origin"}
    assert client.get(f"{base}/me", headers=safe_same_origin).status_code == 200
    assert client.get(f"{base}/me").status_code == 401
    wrong_origin = {"X-Kezza-Web": "1", "Origin": "https://unlisted.example.com"}
    denied = client.post(f"{base}/logout", headers=wrong_origin)
    assert denied.status_code == 403
    assert denied.headers.get("access-control-allow-origin") is None
    assert client.get(f"{base}/me", headers=safe_same_origin).status_code == 200
    logout = client.post(f"{base}/logout", headers=allowed_headers)
    assert logout.status_code == 204
    assert "Max-Age=0" in logout.headers["set-cookie"]
    assert client.get(f"{base}/me", headers=safe_same_origin).status_code == 401


def test_cors_and_validation_error_responses(client):
    preflight = {
        "Origin": "http://localhost:8081",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-kezza-web",
    }
    allowed = client.options("/api/v1/auth/admin/login", headers=preflight)
    assert allowed.status_code == 200
    assert allowed.headers["Access-Control-Allow-Origin"] == preflight["Origin"]
    denied = client.options("/api/v1/auth/admin/login", headers={**preflight, "Origin": "https://unlisted.example.com"})
    assert denied.status_code == 400
    assert "access-control-allow-origin" not in denied.headers

    response = client.post("/api/v1/auth/admin/login", json={"email": "invalid-email", "password": "p" * 129})
    assert response.status_code == 422
    assert response.json() == {"detail": "Invalid request data"}
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-request-id"]


def test_rate_limit_keeps_independent_buckets_and_resets(monkeypatch):
    monkeypatch.setattr("app.http_security.time.monotonic", lambda: 77)
    limiter = ApiRateLimit(window=60)
    assert limiter.check("client-a", "login", 1) == (0, False)
    assert limiter.check("client-a", "login", 1) == (43, True)
    assert limiter.check("client-a", "login", 1) == (43, False)
    assert limiter.check("client-b", "login", 1) == (0, False)
    assert limiter.check("client-a", "otp", 1) == (0, False)
    monkeypatch.setattr("app.http_security.time.monotonic", lambda: 120)
    assert limiter.check("client-a", "login", 1) == (0, False)
