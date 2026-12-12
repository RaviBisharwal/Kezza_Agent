"""Delete security records that have outlived their purpose."""

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models.access_session import AccessSession
from app.models.otp import OtpRequest

logger = logging.getLogger(__name__)

# A challenge lives 10 minutes and the request limits look back 15 minutes, so a
# day leaves a wide margin while keeping a phone's code history short-lived.
OTP_RETENTION = timedelta(days=1)
RETENTION_INTERVAL_SECONDS = 60 * 60


def purge_expired_records(db: Session, *, now: datetime | None = None) -> dict[str, int]:
    now = now or datetime.now(timezone.utc)
    sessions = db.execute(delete(AccessSession).where(AccessSession.expires_at <= now)).rowcount
    challenges = db.execute(delete(OtpRequest).where(OtpRequest.created_at < now - OTP_RETENTION)).rowcount
    db.commit()
    return {"expired_sessions": sessions or 0, "old_otp_challenges": challenges or 0}


async def run_retention_loop(stop: asyncio.Event, *, interval: float = RETENTION_INTERVAL_SECONDS) -> None:
    def purge() -> dict[str, int]:
        with SessionLocal() as db:
            return purge_expired_records(db)

    while not stop.is_set():
        try:
            removed = await asyncio.to_thread(purge)
            if any(removed.values()):
                logger.info("retention_purge expired_sessions=%(expired_sessions)s "
                            "old_otp_challenges=%(old_otp_challenges)s", removed)
        except Exception as error:  # A cleanup outage must never take the API down.
            logger.warning("retention_purge_failed error_type=%s", type(error).__name__)
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except asyncio.TimeoutError:
            continue
