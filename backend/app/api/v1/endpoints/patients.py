from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import and_, case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.agent import Agent
from app.models.branch import Branch
from app.models.patient import Patient
from app.models.points import PointsLedger
from app.models.user import User
from app.schemas.auth import UserProfileSchema
from app.services.access_control import get_session_agent, get_session_patient
from app.services.auth_service import build_user_profile
from app.services.patient_invitation import create_patient_invitation, invitation_summary
from app.services.payment_service import INR_POLICY_VERSION, POINTS_PER_RUPEE_OF_TREATMENT_CREDIT, ensure_patient_wallet
from app.services.wallet_service import _ledger_timestamp

router = APIRouter(prefix="/patients", tags=["Patients"])


class PatientActivity(BaseModel):
    id: UUID
    event_type: str
    points: int
    created_at: str | None


class PatientDashboard(BaseModel):
    total_points: int
    earned_points: int
    redeemed_points: int
    reversed_points: int
    credit_minor_units: int
    currency: str
    points_per_rupee: int
    preferred_branch: str | None
    recent_activity: list[PatientActivity]


class PatientInvitationSummary(BaseModel):
    code: UUID | None
    link: str | None = None
    successful_signups: int


@router.get("/me/invitation", response_model=PatientInvitationSummary)
def get_patient_invitation(
    patient: Patient = Depends(get_session_patient),
    db: Session = Depends(get_db),
) -> dict:
    return invitation_summary(db, patient.id)


@router.post("/me/invitation", response_model=PatientInvitationSummary)
def issue_patient_invitation(
    patient: Patient = Depends(get_session_patient),
    db: Session = Depends(get_db),
) -> dict:
    # Partners refer people with their partner link, so their referrals and commission are tracked.
    if db.scalar(select(User.role).where(User.id == patient.user_id)) != "patient":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Referral partners invite people with their partner link.",
        )
    return create_patient_invitation(db, patient.id)


@router.post("/me/wallet", response_model=UserProfileSchema)
def open_partner_patient_wallet(
    agent: Agent = Depends(get_session_agent),
    db: Session = Depends(get_db),
) -> UserProfileSchema:
    """A referral partner opens a patient wallet on their own account, to use Kezza as a patient too."""
    user = db.get(User, agent.user_id)
    try:
        ensure_patient_wallet(user, db, actor_kind="agent", actor_user_id=user.id)
        db.commit()
    except IntegrityError:
        # A concurrent request opened the wallet first.
        db.rollback()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return UserProfileSchema(**build_user_profile(user, db))


@router.get("/me/dashboard", response_model=PatientDashboard)
def get_patient_dashboard(
    patient: Patient = Depends(get_session_patient),
    db: Session = Depends(get_db),
) -> PatientDashboard:
    points = PointsLedger.points
    patient_ledger = (PointsLedger.patient_id == patient.id, PointsLedger.policy_version == INR_POLICY_VERSION)
    returned = PointsLedger.event_type == "redemption_reversal"
    # Coins returned from a reversed bill are neither earned nor redeemed: they net out the redemption.
    balance, earned, redeemed, reversed_points = db.execute(select(
        func.coalesce(func.sum(points), 0),
        func.coalesce(func.sum(case((and_(points > 0, ~returned), points), else_=0)), 0),
        func.coalesce(func.sum(case((PointsLedger.event_type == "redemption", -points), (returned, -points), else_=0)), 0),
        func.coalesce(func.sum(case((PointsLedger.event_type == "refund_reversal", -points), else_=0)), 0),
    ).where(*patient_ledger)).one()
    recent_entries = db.scalars(
        select(PointsLedger).where(*patient_ledger).order_by(PointsLedger.created_at.desc(), PointsLedger.id.desc()).limit(5)
    ).all()
    branch = db.get(Branch, patient.preferred_branch_id) if patient.preferred_branch_id else None
    return PatientDashboard(
        total_points=balance,
        earned_points=earned,
        redeemed_points=redeemed,
        reversed_points=reversed_points,
        credit_minor_units=balance * 100 // POINTS_PER_RUPEE_OF_TREATMENT_CREDIT,
        currency="INR",
        points_per_rupee=POINTS_PER_RUPEE_OF_TREATMENT_CREDIT,
        preferred_branch=branch.name if branch else None,
        recent_activity=[PatientActivity(
            id=entry.id,
            event_type=entry.event_type,
            points=entry.points,
            created_at=_ledger_timestamp(entry.created_at),
        ) for entry in recent_entries],
    )
