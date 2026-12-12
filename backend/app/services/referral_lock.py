from sqlalchemy import text
from sqlalchemy.orm import Session


def lock_referral_phone(db: Session, phone_e164: str) -> None:
    """Serialize referral writes even before a phone has its first referral row."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
            {"lock_key": f"kezza:referral:{phone_e164}"},
        )
