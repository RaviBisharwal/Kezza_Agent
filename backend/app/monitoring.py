"""Optional alerting: forward security warnings and server errors to Sentry.

Nothing is sent unless SENTRY_DSN is set. Only log records reach Sentry: the app
already logs every security event (lockouts, throttling, refused origins, rejected
codes, internal errors) without passwords, codes, tokens, phone numbers or emails,
so request capture, local variables and request bodies stay switched off.
"""

import logging
import os

from app.config import APP_ENV

logger = logging.getLogger(__name__)

# Repeats every 30 seconds while Google credentials are missing; not a security signal.
QUIET_LOGGERS = ("app.services.sheets_export",)


def _strip_request_data(event, _hint):
    # Belt and braces: no integration that captures requests is enabled, but if one
    # ever is, keep only the method and path.
    request = event.get("request")
    if isinstance(request, dict):
        event["request"] = {key: request[key] for key in ("method",) if key in request}
        url = request.get("url")
        if isinstance(url, str):
            event["request"]["url"] = url.split("?", 1)[0]
    event.pop("user", None)
    return event


def init_alerting(dsn: str | None = None, **overrides) -> bool:
    """Start Sentry when a DSN is configured. Returns whether alerting is on."""
    dsn = (dsn if dsn is not None else os.getenv("SENTRY_DSN", "")).strip()
    if not dsn:
        return False

    import sentry_sdk
    from sentry_sdk.integrations.atexit import AtexitIntegration
    from sentry_sdk.integrations.dedupe import DedupeIntegration
    from sentry_sdk.integrations.logging import LoggingIntegration, ignore_logger

    options = {
        "dsn": dsn,
        "environment": APP_ENV,
        "send_default_pii": False,
        "include_local_variables": False,   # stack frames can hold passwords and codes
        "max_request_body_size": "never",
        "traces_sample_rate": 0.0,
        "default_integrations": False,
        "auto_enabling_integrations": False,
        "integrations": [
            LoggingIntegration(level=logging.INFO, event_level=logging.WARNING),
            DedupeIntegration(),
            AtexitIntegration(),
        ],
        "before_send": _strip_request_data,
        **overrides,
    }
    sentry_sdk.init(**options)
    for name in QUIET_LOGGERS:
        ignore_logger(name)
    logger.info("Alerting enabled: warnings and errors are forwarded to Sentry.")
    return True
