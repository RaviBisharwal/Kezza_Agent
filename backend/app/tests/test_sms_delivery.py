"""Verification codes by SMS: random codes, MSG91 delivery, and what happens when it fails."""

import logging
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
import requests
from sqlalchemy import select

from app.config import DEV_OTP_CODE
from app.models.otp import OtpRequest
from app.models.user import User
from app.services import sms
from app.services.auth_service import _new_otp_code
from app.services.sms import Msg91Sender, SmsDeliveryError, SmsNotConfigured

BACKEND = Path(__file__).resolve().parents[2]
PHONE = "+919876543210"
CODE = "482915"  # must not overlap PHONE, or "code not in text" checks match the number
AUTH_KEY = "msg91-secret-auth-key"
REQUEST = "/api/v1/auth/otp/request"
VERIFY = "/api/v1/auth/otp/verify"


class FakeResponse:
    def __init__(self, status_code=200, body=None, text=None):
        self.status_code = status_code
        self._body = body
        self._text = text

    def json(self):
        if self._text is not None:
            raise ValueError("not json")
        return self._body


class FakeSender:
    """Records what would have been texted, in place of MSG91."""

    def __init__(self, error=None):
        self.sent = []
        self.error = error

    def send_otp(self, phone_e164, code):
        if self.error:
            raise self.error
        self.sent.append((phone_e164, code))


def with_sender(sender):
    return patch("app.services.auth_service.get_otp_sender", return_value=sender)


def challenges(db, phone):
    return db.scalars(select(OtpRequest).where(OtpRequest.phone_e164 == phone)).all()


# -- the MSG91 request ---------------------------------------------------------

def test_msg91_request_follows_the_send_otp_api():
    calls = []

    def fake_post(*args, **kwargs):
        calls.append((args, kwargs))
        return FakeResponse(200, {"type": "success", "request_id": "req-123"})

    Msg91Sender(AUTH_KEY, "template-abc", post=fake_post).send_otp(PHONE, CODE)

    (url,), kwargs = calls[0]
    assert url == "https://control.msg91.com/api/v5/otp"
    assert kwargs["params"] == {"template_id": "template-abc", "mobile": "919876543210", "otp": CODE, "otp_length": 6}
    assert kwargs["headers"]["authkey"] == AUTH_KEY
    assert kwargs["headers"]["content-type"] == "application/json"
    assert kwargs["json"] == {}
    assert kwargs["allow_redirects"] is False
    connect, read = kwargs["timeout"]
    assert 0 < connect <= 10 and 0 < read <= 30
    # The secret key travels in a header only, never in the URL that gets logged.
    assert AUTH_KEY not in str(kwargs["params"]) and AUTH_KEY not in url


def test_a_success_reply_is_accepted_and_logged_without_the_code(caplog):
    sender = Msg91Sender(AUTH_KEY, "t", post=lambda *a, **k: FakeResponse(200, {"type": "success", "request_id": "req-123"}))
    with caplog.at_level(logging.INFO, logger="app.services.sms"):
        sender.send_otp(PHONE, CODE)
    assert "req-123" in caplog.text
    assert CODE not in caplog.text and "9876543210" not in caplog.text and AUTH_KEY not in caplog.text


@pytest.mark.parametrize("status, body", [
    (200, {"type": "error", "message": "The provided flow ID or template ID is invalid."}),  # as MSG91 really answers
    (401, {"type": "error", "message": "Authentication failure"}),
    (500, {"type": "success", "request_id": "x"}),  # a success body on a failing status is not trusted
    (200, {"message": "no type field"}),
    (200, ["not", "an", "object"]),
    (200, {"type": "error", "message": f"Number {PHONE[1:]} is blocked, code {CODE}0"}),
])
def test_anything_but_an_explicit_success_is_a_failed_delivery(status, body):
    sender = Msg91Sender(AUTH_KEY, "t", post=lambda *a, **k: FakeResponse(status, body))
    with pytest.raises(SmsDeliveryError) as raised:
        sender.send_otp(PHONE, CODE)
    message = str(raised.value)
    assert f"HTTP {status}" in message
    assert CODE not in message and PHONE[1:] not in message and AUTH_KEY not in message


def test_an_unreadable_reply_is_a_failed_delivery():
    sender = Msg91Sender(AUTH_KEY, "t", post=lambda *a, **k: FakeResponse(200, text="<html>gateway</html>"))
    with pytest.raises(SmsDeliveryError, match="no readable reply"):
        sender.send_otp(PHONE, CODE)


@pytest.mark.parametrize("error", [
    requests.ConnectionError(f"HTTPSConnectionPool: POST /api/v5/otp?mobile={PHONE[1:]}&otp={CODE} failed"),
    requests.Timeout(f"read timed out: /api/v5/otp?otp={CODE}"),
])
def test_a_network_failure_never_leaks_the_request_url(error):
    def failing_post(*args, **kwargs):
        raise error

    with pytest.raises(SmsDeliveryError) as raised:
        Msg91Sender(AUTH_KEY, "t", post=failing_post).send_otp(PHONE, CODE)
    assert type(error).__name__ in str(raised.value)
    assert CODE not in str(raised.value) and PHONE[1:] not in str(raised.value)
    assert raised.value.__cause__ is None and raised.value.__suppress_context__


# -- codes ---------------------------------------------------------------------

def test_codes_are_random_six_digits_without_a_leading_zero():
    codes = [_new_otp_code() for _ in range(500)]
    assert all(len(code) == 6 and code.isdigit() and code[0] != "0" for code in codes)
    assert len(set(codes)) > 400


def test_a_texted_code_is_what_verifies_and_is_never_shown_to_the_app(client, db_session):
    assert DEV_OTP_CODE != CODE
    sender = FakeSender()
    with (
        with_sender(sender),
        patch("app.services.auth_service._new_otp_code", return_value=CODE),
        patch("app.api.v1.endpoints.auth.APP_ENV", "development"),
    ):
        response = client.post(REQUEST, json={"phone_e164": PHONE})

    assert response.status_code == 200, response.text
    assert "dev_code" not in response.json()  # even in development, a texted code is not echoed back
    # The person is texted the freshly generated code, never the well-known development one.
    assert sender.sent == [(PHONE, CODE)]
    stored = challenges(db_session, PHONE)[0].otp_code
    assert stored != CODE and CODE not in response.text  # kept as a keyed hash, not as text

    # The well-known development code must not unlock a number that was texted a real one.
    assert client.post(VERIFY, json={"phone_e164": PHONE, "otp_code": DEV_OTP_CODE}).status_code == 400
    verified = client.post(VERIFY, json={"phone_e164": PHONE, "otp_code": CODE})
    assert verified.status_code == 200, verified.text
    assert verified.json()["status"] == "needs_registration"


def test_without_a_provider_development_keeps_its_fixed_visible_code(client):
    with with_sender(None), patch("app.api.v1.endpoints.auth.APP_ENV", "development"):
        response = client.post(REQUEST, json={"phone_e164": PHONE})
    assert response.json()["dev_code"] == DEV_OTP_CODE


# -- failures ------------------------------------------------------------------

def test_an_undelivered_code_is_dropped_and_does_not_lock_the_person_out(client, db_session):
    failing = FakeSender(error=SmsDeliveryError("MSG91 did not accept the message (HTTP 200: template invalid)."))
    with with_sender(failing):
        refused = client.post(REQUEST, json={"phone_e164": PHONE})

    assert refused.status_code == 503
    assert refused.json()["detail"] == "We could not send the verification code. Please try again in a moment."
    assert "MSG91" not in refused.text and "template" not in refused.text  # provider details stay in the logs
    assert challenges(db_session, PHONE) == []  # nothing to verify, and nothing counted against them

    working = FakeSender()
    with with_sender(working):
        retry = client.post(REQUEST, json={"phone_e164": PHONE})
    assert retry.status_code == 200, retry.text  # no 60-second wait after a failed send
    assert len(working.sent) == 1


def test_rate_limits_apply_before_any_sms_is_paid_for(client):
    sender = FakeSender()
    with with_sender(sender):
        assert client.post(REQUEST, json={"phone_e164": PHONE}).status_code == 200
        assert client.post(REQUEST, json={"phone_e164": PHONE}).status_code == 429
    assert len(sender.sent) == 1


def test_an_administrators_number_is_never_texted(client, db_session):
    db_session.add(User(phone_e164=PHONE, full_name="Admin", email="a@example.com", role="admin"))
    db_session.commit()
    sender = FakeSender()
    with with_sender(sender):
        assert client.post(REQUEST, json={"phone_e164": PHONE}).status_code == 200
    assert sender.sent == []


def test_production_without_a_provider_cannot_issue_codes(client, db_session):
    with patch.object(sms, "SMS_PROVIDER", ""):
        response = client.post(REQUEST, json={"phone_e164": PHONE})
    assert response.status_code == 503
    assert "configure an SMS provider" in response.json()["detail"]
    assert challenges(db_session, PHONE) == []


def test_the_configured_provider_decides_the_sender():
    with patch.object(sms, "SMS_PROVIDER", "dev"):
        assert sms.get_otp_sender() is None
    with patch.object(sms, "SMS_PROVIDER", ""), pytest.raises(SmsNotConfigured):
        sms.get_otp_sender()
    with patch.multiple(sms, SMS_PROVIDER="msg91", MSG91_AUTH_KEY=AUTH_KEY, MSG91_TEMPLATE_ID="template-abc"):
        assert isinstance(sms.get_otp_sender(), Msg91Sender)


# -- configuration -------------------------------------------------------------

def load_config(tmp_path, **env):
    """Import app.config in a clean process with exactly this environment."""
    empty_env_file = tmp_path / "empty.env"
    empty_env_file.write_text("")
    clean = {key: value for key, value in os.environ.items()
             if not key.startswith(("SMS_", "MSG91_", "APP_ENV", "JWT_SECRET", "PAYMENT_", "DEV_OTP"))}
    result = subprocess.run(
        [sys.executable, "-c", "import app.config as c; print(c.SMS_PROVIDER or 'unset')"],
        cwd=BACKEND, capture_output=True, text=True,
        env={**clean, "PYTHONPATH": str(BACKEND), "KEZZA_BACKEND_ENV": str(empty_env_file), **env},
    )
    return result.returncode, result.stdout.strip(), result.stderr


LONG_SECRET = "x" * 40
MSG91 = {"MSG91_AUTH_KEY": AUTH_KEY, "MSG91_TEMPLATE_ID": "template-abc"}


@pytest.mark.parametrize("env, provider", [
    ({"APP_ENV": "development"}, "dev"),                                                       # local default
    ({"APP_ENV": "development", "SMS_PROVIDER": "msg91", **MSG91}, "msg91"),                    # real SMS from a dev machine
    ({"APP_ENV": "test", "SMS_PROVIDER": "msg91", **MSG91}, "dev"),                             # tests never send SMS
    ({"APP_ENV": "production", "JWT_SECRET": LONG_SECRET, "SMS_PROVIDER": "msg91", **MSG91}, "msg91"),
    ({"APP_ENV": "production", "JWT_SECRET": LONG_SECRET}, "unset"),                            # starts, but codes return 503
])
def test_valid_provider_settings(tmp_path, env, provider):
    code, out, err = load_config(tmp_path, **env)
    assert code == 0, err
    assert out == provider


@pytest.mark.parametrize("env, complaint", [
    ({"APP_ENV": "production", "JWT_SECRET": LONG_SECRET, "SMS_PROVIDER": "dev"}, "only allowed in development and test"),
    ({"APP_ENV": "development", "SMS_PROVIDER": "msg91"}, "needs MSG91_AUTH_KEY and MSG91_TEMPLATE_ID"),
    ({"APP_ENV": "development", "SMS_PROVIDER": "msg91", "MSG91_AUTH_KEY": AUTH_KEY}, "needs MSG91_AUTH_KEY and MSG91_TEMPLATE_ID"),
    ({"APP_ENV": "development", "SMS_PROVIDER": "twilio"}, "must be 'msg91', 'dev', or unset"),
])
def test_unsafe_or_incomplete_provider_settings_stop_the_server_starting(tmp_path, env, complaint):
    code, _, err = load_config(tmp_path, **env)
    assert code != 0
    assert complaint in err
