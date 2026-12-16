import uuid
from datetime import date, datetime, timezone

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.config import APP_PUBLIC_URL
from app.models.agent import Agent
from app.models.branch import Branch
from app.models.referral import Referral, today_ist
from app.models.user import User
from app.services.agent_reward_service import add_referral_bonus
from app.services.domain_audit import record_domain_event
from app.services.referral_lock import lock_referral_phone


class ReferralAlreadyExists(ValueError):
    def __init__(self, referral_id: uuid.UUID | None) -> None:
        self.referral_id = referral_id
        message = (
            "This referral is already in your Patients list." if referral_id is not None
            else "This mobile number is unavailable for referral. Contact the clinic if you need help."
        )
        super().__init__(message)


def list_partner_network(sponsor_id: uuid.UUID, db: Session) -> list[dict]:
    """Partners who signed up with this sponsor's code, newest first, with their lead counts.

    Only direct recruits are listed, and no phone numbers or other contact details.
    """
    converted = func.coalesce(func.sum(case((Referral.status == "converted", 1), else_=0)), 0)
    rows = db.execute(
        select(Agent.agent_code, User.full_name, Agent.status, Agent.created_at, func.count(Referral.id), converted)
        .join(User, User.id == Agent.user_id)
        .outerjoin(Referral, Referral.referring_agent_id == Agent.id)
        .where(Agent.sponsor_agent_id == sponsor_id)
        .group_by(Agent.id, Agent.agent_code, User.full_name, Agent.status, Agent.created_at)
        .order_by(Agent.created_at.desc(), Agent.agent_code)
        .limit(500)
    )
    return [
        {
            "agent_code": code,
            "full_name": name,
            "status": agent_status,
            "joined_at": joined_at,
            "total_referrals": total,
            "converted_count": int(converted_total),
        }
        for code, name, agent_status, joined_at, total, converted_total in rows
    ]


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

    sponsor = db.get(Agent, agent.sponsor_agent_id) if agent.sponsor_agent_id else None

    # Opens this app's join screen with the partner's code: in the phone's browser, or in the
    # installed app (`scheme` in app.json) when no web address is configured.
    app_address = f"{APP_PUBLIC_URL}/" if APP_PUBLIC_URL else "kezza-agent://"
    referral_link = f"{app_address}join?code={agent.agent_code}"

    return {
        "agent_code": agent.agent_code,
        "referral_link": referral_link,
        "total_referrals": total_count,
        "converted_count": converted_count,
        "sponsor_code": sponsor.agent_code if sponsor else None,
    }


def list_agent_referrals(agent_id: uuid.UUID, db: Session) -> list[dict]:
    stmt = (
        select(Referral)
        .where(Referral.referring_agent_id == agent_id)
        .order_by(Referral.created_at.desc())
    )
    return [_referral_data(referral) for referral in db.scalars(stmt)]


def list_active_branches(db: Session) -> list[dict]:
    rows = db.scalars(select(Branch).where(Branch.is_active.is_(True)).order_by(Branch.name, Branch.code))
    return [{"branch_id": str(row.id), "code": row.code, "name": row.name, "city": row.city} for row in rows]


def _referral_data(referral: Referral) -> dict:
    return {
        "id": str(referral.id),
        "patient_name": referral.patient_name,
        "patient_phone_e164": referral.patient_phone_e164,
        "referring_agent_id": str(referral.referring_agent_id),
        "status": referral.status,
        "service_interest": referral.service_interest,
        "referral_date": referral.referral_date.isoformat(),
        "visit_date": referral.visit_date.isoformat() if referral.visit_date else None,
        "created_at": referral.created_at.isoformat() if referral.created_at else "",
        "converted_at": referral.converted_at.isoformat() if referral.converted_at else None,
    }


def create_referral_lead(
    agent_id: uuid.UUID,
    patient_name: str,
    patient_phone_e164: str,
    service_interest: str,
    preferred_branch_id: uuid.UUID | None,
    db: Session,
    *,
    referral_date: date | None = None,
    visit_date: date | None = None,
    follow_up_consent: bool = False,
    sheet_export_consent: bool = False,
) -> dict:
    # Protect the duplicate check and insert as one operation for this phone.
    lock_referral_phone(db, patient_phone_e164)
    existing = db.scalars(
        select(Referral)
        .where(Referral.patient_phone_e164 == patient_phone_e164)
        .order_by(Referral.created_at, Referral.id)
        .limit(1)
    ).first()

    if existing:
        raise ReferralAlreadyExists(existing.id if existing.referring_agent_id == agent_id else None)

    # A phone number alone cannot assign an existing account to an agent.
    if db.scalar(select(User.id).where(User.phone_e164 == patient_phone_e164)) is not None:
        raise ReferralAlreadyExists(None)

    if preferred_branch_id is not None:
        branch = db.get(Branch, preferred_branch_id)
        if branch is None or not branch.is_active:
            raise ValueError("Choose an active branch.")

    agent = db.scalar(select(Agent).where(Agent.id == agent_id, Agent.status == "active").with_for_update(key_share=True))
    if agent is None:
        raise PermissionError("Active agent profile required")

    now = datetime.now(timezone.utc)
    referral = Referral(
        patient_name=patient_name,
        patient_phone_e164=patient_phone_e164,
        referring_agent_id=agent_id,
        preferred_branch_id=preferred_branch_id,
        service_interest=service_interest,
        referral_date=referral_date or today_ist(),
        visit_date=visit_date,
        follow_up_consented_at=now if follow_up_consent else None,
        sheet_export_consented_at=now if sheet_export_consent else None,
        status="registered",
    )
    db.add(referral)
    db.flush()
    points_awarded = add_referral_bonus(referral, db)
    record_domain_event(db, "referral.created", "referral", referral.id, actor_kind="agent", actor_user_id=agent.user_id)
    return {**_referral_data(referral), "referral_points_awarded": points_awarded}
