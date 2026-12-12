from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.branch import Branch
from app.models.patient import Patient
from app.models.points import PointsLedger
from app.services.access_control import get_session_patient
from app.services.patient_invitation import create_patient_invitation, invitation_summary
from app.services.payment_service import INR_POLICY_VERSION, POINTS_PER_RUPEE_OF_TREATMENT_CREDIT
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
    return create_patient_invitation(db, patient.id)


@router.get("/me/dashboard", response_model=PatientDashboard)
def get_patient_dashboard(
    patient: Patient = Depends(get_session_patient),
    db: Session = Depends(get_db),
) -> PatientDashboard:
    points = PointsLedger.points
    patient_ledger = (PointsLedger.patient_id == patient.id, PointsLedger.policy_version == INR_POLICY_VERSION)
    balance, earned, redeemed, reversed_points = db.execute(select(
        func.coalesce(func.sum(points), 0),
        func.coalesce(func.sum(case((points > 0, points), else_=0)), 0),
        func.coalesce(func.sum(case((PointsLedger.event_type == "redemption", -points), else_=0)), 0),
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
