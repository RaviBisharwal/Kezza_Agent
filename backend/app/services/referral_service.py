import uuid
from datetime import date, datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.agent import Agent
from app.models.branch import Branch
from app.models.referral import Referral, today_ist
from app.models.user import User
from app.services.agent_reward_service import add_referral_bonus
from app.services.referral_lock import lock_referral_phone


def get_agent_referral_summary(agent_id: uuid.UUID, db: Session) -> dict:
    agent = db.get(Agent, agent_id)
    if not agent:
        raise ValueError("Agent not found")

    total_count = db.scalar(
        select(func.count(Referral.id)).where(Referral.referring_agent_id == agent.id)
    ) or 0

    converted_count = db.scalar(
        select(func.count(Referral.id)).where(
            Referral.referring_agent_id == agent.id,
            Referral.status == "converted",
        )
    ) or 0

    # This link opens the Kezza patient app with the existing referral code.
    referral_link = f"kezzamobile://login?ref={agent.agent_code}"

    return {
        "agent_code": agent.agent_code,
        "referral_link": referral_link,
        "total_referrals": total_count,
        "converted_count": converted_count,
    }


def list_agent_referrals(agent_id: uuid.UUID, db: Session) -> list[dict]:
    stmt = (
        select(Referral)
        .where(Referral.referring_agent_id == agent_id)
        .order_by(Referral.created_at.desc())
    )
    return [_referral_data(referral) for referral in db.scalars(stmt)]


def _referral_data(referral: Referral) -> dict:
    return {
        "id": str(referral.id),
        "patient_name": referral.patient_name,
        "patient_phone_e164": referral.patient_phone_e164,
        "referring_agent_id": str(referral.referring_agent_id),
        "status": referral.status,
        "service_interest": referral.service_interest,
        "referral_date": referral.referral_date.isoformat(),
        "created_at": referral.created_at.isoformat() if referral.created_at else "",
        "converted_at": referral.converted_at.isoformat() if referral.converted_at else None,
    }


def create_referral_lead(
    agent_id: uuid.UUID,
    patient_name: str,
    patient_phone_e164: str,
    service_interest: str,
    preferred_branch_id: str | None,
    db: Session,
    *,
    referral_date: date | None = None,
    sheet_export_consent: bool = False,
) -> dict:
    # Protect the duplicate check and insert as one operation for this phone.
    lock_referral_phone(db, patient_phone_e164)
    existing = db.scalars(
        select(Referral).where(Referral.patient_phone_e164 == patient_phone_e164)
    ).first()

    if existing:
        raise ValueError(f"Patient with number {patient_phone_e164} has already been registered or referred.")

    # Link a registered patient account when the number is already in use.
    patient_user = db.scalars(
        select(User).where(User.phone_e164 == patient_phone_e164)
    ).first()
    if patient_user is not None and patient_user.role != "patient":
        raise ValueError("This mobile number belongs to a non-patient account.")

    try:
        branch_uuid = uuid.UUID(preferred_branch_id) if preferred_branch_id else None
    except ValueError as exc:
        raise ValueError("Preferred branch ID is invalid.") from exc
    if branch_uuid is not None and db.get(Branch, branch_uuid) is None:
        raise ValueError("Preferred branch was not found.")

    referral = Referral(
        patient_user_id=patient_user.id if patient_user else None,
        patient_name=patient_name,
        patient_phone_e164=patient_phone_e164,
        referring_agent_id=agent_id,
        preferred_branch_id=branch_uuid,
        service_interest=service_interest,
        referral_date=referral_date or today_ist(),
        sheet_export_consented_at=datetime.now(timezone.utc) if sheet_export_consent else None,
        status="registered",
    )
    db.add(referral)
    db.flush()
    add_referral_bonus(referral, db)
    db.commit()
    db.refresh(referral)

    return _referral_data(referral)
