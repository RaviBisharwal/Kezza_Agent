"""Delivery of one-time verification codes by SMS."""

import logging
import re
from typing import Callable, Protocol

import requests

from app.config import MSG91_AUTH_KEY, MSG91_TEMPLATE_ID, SMS_PROVIDER

logger = logging.getLogger(__name__)
# urllib3 logs the full request path at DEBUG, and MSG91 takes the code in the query string.
logging.getLogger("urllib3").setLevel(logging.WARNING)

MSG91_OTP_URL = "https://control.msg91.com/api/v5/otp"
MSG91_TIMEOUT = (4, 10)  # connect, read


class SmsNotConfigured(RuntimeError):
    """No way to deliver codes is configured, so none can be requested."""


class SmsDeliveryError(Exception):
    """A code could not be sent. The message is safe to log: it never holds the code, number or key."""


class OtpSender(Protocol):
    def send_otp(self, phone_e164: str, code: str) -> None: ...


def mask_phone(phone_e164: str) -> str:
    return f"{phone_e164[:3]}{'*' * max(len(phone_e164) - 7, 0)}{phone_e164[-4:]}"


class Msg91Sender:
    """Sends our own six-digit code with an OTP template through MSG91's Send OTP API (v5).

    MSG91 only delivers the message. The code is stored, expired, rate limited and
    checked by this server, never by MSG91's Verify OTP.
    """

    def __init__(self, auth_key: str, template_id: str, post: Callable[..., requests.Response] = requests.post):
        self._auth_key = auth_key
        self._template_id = template_id
        self._post = post

    def send_otp(self, phone_e164: str, code: str) -> None:
        try:
            response = self._post(
                MSG91_OTP_URL,
                params={
                    "template_id": self._template_id,
                    "mobile": phone_e164.lstrip("+"),  # international format with country code, no plus
                    "otp": code,
                    "otp_length": len(code),
                },
                headers={"authkey": self._auth_key, "content-type": "application/json", "accept": "application/json"},
                json={},
                timeout=MSG91_TIMEOUT,
                allow_redirects=False,
            )
        except requests.RequestException as error:
            # The exception text can hold the request URL, and so the code. Keep only its type.
            raise SmsDeliveryError(f"Could not reach MSG91 ({type(error).__name__}).") from None

        # MSG91 reports many failures (bad template, bad number) as HTTP 200 with "type": "error".
        try:
            body = response.json()
        except ValueError:
            body = None
        if isinstance(body, dict) and response.status_code == 200 and body.get("type") == "success":
            logger.info("OTP SMS to %s accepted by MSG91 (request %s).", mask_phone(phone_e164), _safe(body.get("request_id")))
            return
        reason = "delivery rejected" if isinstance(body, dict) else "no readable reply"
        raise SmsDeliveryError(f"MSG91 did not accept the message (HTTP {response.status_code}: {reason}).")


def _safe(value: object) -> str:
    """Keep provider correlation IDs on a single log line."""
    sanitized = re.sub(r"[^A-Za-z0-9._-]", "_", str(value or "unknown"))
    return re.sub(r"[0-9]{6,}", "***", sanitized)[:120]


def get_otp_sender() -> OtpSender | None:
    """The configured sender, or None when development delivery is on (nothing is sent)."""
    if SMS_PROVIDER == "msg91":
        return Msg91Sender(MSG91_AUTH_KEY, MSG91_TEMPLATE_ID)
    if SMS_PROVIDER == "dev":
        return None
    raise SmsNotConfigured("OTP delivery is unavailable: configure an SMS provider (SMS_PROVIDER=msg91)")
