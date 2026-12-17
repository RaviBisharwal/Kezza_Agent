import logging
import time
from uuid import uuid4

from fastapi import HTTPException, Request
from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import APP_ENV, IS_PRODUCTION, WEB_ALLOWED_ORIGINS, WEB_SESSION_HEADER
from app.services.session_service import is_trusted_web_request

logger = logging.getLogger("app.security")
MAX_BODY_BYTES = 256 * 1024
# Requests a minute from one address. Everyone on a clinic's Wi-Fi shares an address, and an open
# Home screen sends about 48 a minute, so this has room for some 60 phones.
API_LIMIT = 3_000
_AUTH_LIMITS = {
    "/api/v1/auth/admin/login": ("admin_login", 20),
    "/api/v1/auth/otp/request": ("otp_request", 12),
    "/api/v1/auth/otp/verify": ("otp_verify", 40),
    "/api/v1/auth/register": ("registration", 20),
}


class ApiRateLimit:
    """A bounded per-process fallback. The public gateway enforces shared limits."""

    def __init__(self, *, window: int = 60, capacity: int = 16_384):
        self.window = window
        self.capacity = capacity
        self.start: int | None = None
        self.counters: dict[tuple[str, str], int] = {}

    def check(self, client: str, group: str, limit: int) -> tuple[int, bool]:
        now = int(time.monotonic())
        start = now - now % self.window
        if self.start != start:
            self.start = start
            self.counters.clear()

        key = (client, group)
        count = self.counters.get(key, 0)
        retry_after = start + self.window - now
        if not count and len(self.counters) >= self.capacity:
            return retry_after, False
        if count > limit:
            return retry_after, False
        self.counters[key] = count + 1
        return (retry_after, True) if count == limit else (0, False)


class HttpSecurityMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app
        self.rates = ApiRateLimit()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request = Request(scope)
        path = request.url.path.rstrip("/") or "/"
        is_api = path == "/api/v1" or path.startswith("/api/v1/")
        request_id = uuid4().hex
        request.state.request_id = request_id
        response_started = False

        async def secured_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "no-referrer"
                headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
                if is_api or IS_PRODUCTION:
                    headers["Cache-Control"] = "no-store"
                    headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
                if IS_PRODUCTION and request.url.scheme == "https":
                    headers["Strict-Transport-Security"] = "max-age=31536000"
            await send(message)

        async def reject(status: int, detail: str, headers: dict | None = None) -> None:
            response_headers = headers or {}
            origin = request.headers.get("origin")
            if origin is not None and origin in WEB_ALLOWED_ORIGINS:
                response_headers.update({
                    "Access-Control-Allow-Origin": origin,
                    "Access-Control-Allow-Credentials": "true",
                    "Access-Control-Expose-Headers": "Retry-After, X-Request-ID",
                    "Vary": "Origin",
                })
            await JSONResponse({"detail": detail}, status_code=status, headers=response_headers)(scope, receive, secured_send)

        # TLS is terminated at an ingress that overwrites forwarded headers. Probes carry no client data.
        is_probe = request.method in {"GET", "HEAD"} and path in {"/health", "/health/db"}
        if IS_PRODUCTION and request.url.scheme != "https" and not is_probe:
            await reject(400, "HTTPS is required")
            return

        if is_api and request.method != "OPTIONS":
            origin = request.headers.get("origin")
            if (
                (WEB_SESSION_HEADER in request.headers and not is_trusted_web_request(request))
                or (origin is not None and origin not in WEB_ALLOWED_ORIGINS and request.method not in {"GET", "HEAD"})
            ):
                logger.warning("browser_origin_refused request_id=%s", request_id)
                await reject(403, "Browser origin is not allowed")
                return

            if APP_ENV != "test":
                client = request.client.host if request.client else "unknown"
                route_limit = _AUTH_LIMITS.get(path) if request.method == "POST" else None
                limits = (("api", API_LIMIT), route_limit) if route_limit else (("api", API_LIMIT),)
                for group, limit in limits:
                    retry_after, first_denial = self.rates.check(client, group, limit)
                    if retry_after:
                        if first_denial:
                            logger.warning("api_rate_limit_reached route_group=%s request_id=%s", group, request_id)
                        await reject(429, "Too many requests. Try again shortly.", {"Retry-After": str(retry_after)})
                        return

        content_length = request.headers.get("content-length") if is_api else None
        if content_length is not None:
            if not content_length.isascii() or not content_length.isdecimal() or len(content_length) > 12:
                await reject(400, "Invalid request length")
                return
            if int(content_length) > MAX_BODY_BYTES:
                await reject(413, "Request body is too large")
                return

        body_length = 0

        async def limited_receive() -> Message:
            nonlocal body_length
            message = await receive()
            if is_api and message["type"] == "http.request":
                body_length += len(message.get("body", b""))
                if body_length > MAX_BODY_BYTES:
                    raise HTTPException(413, "Request body is too large")
            return message

        try:
            await self.app(scope, limited_receive, secured_send)
        except Exception as error:
            route = scope.get("route")
            logger.error(
                "api_internal_error request_id=%s route=%s error_type=%s",
                request_id, getattr(route, "name", "unmatched"), type(error).__name__,
            )
            if APP_ENV == "test" or response_started:
                raise
            await reject(500, "An internal error occurred")
