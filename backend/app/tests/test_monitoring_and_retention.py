import json
import os
import subprocess
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import select

from app.models.access_session import AccessSession
from app.models.otp import OtpRequest
from app.models.user import User
from app.monitoring import init_alerting
from app.services.retention import OTP_RETENTION, purge_expired_records

BACKEND = Path(__file__).resolve().parents[2]


# -- alerting ----------------------------------------------------------------------

def test_alerting_stays_off_without_a_dsn(monkeypatch):
    monkeypatch.delenv("SENTRY_DSN", raising=False)
    assert init_alerting() is False


ALERT_PROBE = r"""
import json, logging
from sentry_sdk.transport import Transport
from app.monitoring import init_alerting

class Capture(Transport):
    def __init__(self):
        super().__init__({})
        self.events = []
    def capture_envelope(self, envelope):
        event = envelope.get_event()
        if event is not None:
            self.events.append(event)

logging.basicConfig(level=logging.INFO)  # as app.main configures it
capture = Capture()
assert init_alerting("https://public@o0.ingest.example.invalid/1", transport=capture)
security = logging.getLogger("app.services.auth_service")
security.info("event=admin_login_rejected account=%s", "routine-info")
security.warning("event=admin_account_locked account=%s", "tag-123")
logging.getLogger("app.services.sheets_export").warning("Google Sheets lead export is unavailable (X).")

def record_lead(patient_phone):  # a name Sentry's own scrubber does not know
    try:
        raise RuntimeError("database went away")
    except RuntimeError:
        logging.getLogger("app.security").exception("api_internal_error route=lead")

record_lead("+919876501234")
import sentry_sdk; sentry_sdk.flush()
print(json.dumps(capture.events, default=str))
"""


def test_security_warnings_become_alerts_without_secrets_or_request_data(tmp_path):
    empty_env_file = tmp_path / "empty.env"
    empty_env_file.write_text("")
    env = {k: v for k, v in os.environ.items() if not k.startswith(("SENTRY_", "APP_ENV"))}
    env.update(PYTHONPATH=str(BACKEND), KEZZA_BACKEND_ENV=str(empty_env_file), APP_ENV="test",
               DATABASE_URL="sqlite:///:memory:")
    result = subprocess.run([sys.executable, "-c", ALERT_PROBE], cwd=BACKEND, env=env,
                            capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stderr[-2000:]
    events = json.loads(result.stdout.strip().splitlines()[-1])
    raw = json.dumps(events)

    messages = [e.get("logentry", {}).get("message", "") for e in events]
    assert any("admin_account_locked" in m for m in messages)       # warnings alert
    assert any("api_internal_error" in m for m in messages)         # errors alert
    assert not any("admin_login_rejected" in m for m in messages)   # routine info does not
    assert not any("Google Sheets" in m for m in messages)          # known noisy logger is muted
    frames = [frame for e in events for value in e.get("exception", {}).get("values", [])
              for frame in value.get("stacktrace", {}).get("frames", [])]
    assert frames and all("vars" not in frame for frame in frames)  # no stack-frame variables
    assert "9876501234" not in raw
    assert all("request" not in e and "user" not in e for e in events)
    assert all(e.get("environment") == "test" for e in events)


def test_the_scrubber_keeps_only_the_method_and_path():
    from app.monitoring import _strip_request_data
    event = {
        "message": "boom",
        "user": {"ip_address": "203.0.113.9", "email": "someone@example.com"},
        "request": {
            "method": "POST",
            "url": "https://api.kezza.test/api/v1/admin/patients/search?q=%2B919876501234",
            "headers": {"Authorization": "Bearer secret-token", "Cookie": "kezza=1"},
            "cookies": {"kezza": "1"},
            "data": {"password": "hunter2-hunter2"},
            "query_string": "q=%2B919876501234",
            "env": {"REMOTE_ADDR": "203.0.113.9"},
        },
    }
    cleaned = _strip_request_data(event, None)
    assert cleaned["request"] == {"method": "POST", "url": "https://api.kezza.test/api/v1/admin/patients/search"}
    assert "user" not in cleaned and cleaned["message"] == "boom"


# -- retention ---------------------------------------------------------------------

def test_expired_sessions_and_old_codes_are_purged_and_live_ones_kept(db_session):
    now = datetime.now(timezone.utc)
    user = User(full_name="Retention test", phone_e164="+919821000099", role="agent")
    db_session.add(user)
    db_session.flush()
    live, expired = uuid.uuid4(), uuid.uuid4()
    db_session.add_all([
        AccessSession(id=live, user_id=user.id, expires_at=now + timedelta(hours=1)),
        AccessSession(id=expired, user_id=user.id, expires_at=now - timedelta(seconds=1)),
    ])
    recent, stale = uuid.uuid4(), uuid.uuid4()
    db_session.add_all([
        OtpRequest(id=recent, phone_e164=user.phone_e164, otp_code="r" * 43, is_verified=False,
                   created_at=now - timedelta(minutes=20), expires_at=now - timedelta(minutes=10)),
        OtpRequest(id=stale, phone_e164=user.phone_e164, otp_code="s" * 43, is_verified=True,
                   created_at=now - OTP_RETENTION - timedelta(minutes=1),
                   expires_at=now - OTP_RETENTION + timedelta(minutes=9)),
    ])
    db_session.commit()

    removed = purge_expired_records(db_session, now=now)

    assert removed == {"expired_sessions": 1, "old_otp_challenges": 1}
    assert set(db_session.scalars(select(AccessSession.id)).all()) == {live}
    assert set(db_session.scalars(select(OtpRequest.id).where(OtpRequest.phone_e164 == user.phone_e164)).all()) == {recent}
    assert purge_expired_records(db_session, now=now) == {"expired_sessions": 0, "old_otp_challenges": 0}
