from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import APP_ENV
from app.database import get_db
from app.models.agent import Agent
from app.models.patient import Patient
from app.models.referral import Referral
from app.schemas.referrals import (
    AgentReferralCodeSchema,
    BranchOptionSchema,
    CreatedReferralSchema,
    PartnerNetworkMemberSchema,
    PatientAttributionSchema,
    ReferralLeadCreateSchema,
    ReferralResponseSchema,
)
from app.services.access_control import get_session_agent, get_session_patient, require_active_agent
from app.services.auth_service import get_current_user
from app.services.sheets_export import SheetDestination
from app.services.referral_service import (
    ReferralAlreadyExists,
    create_referral_lead,
    get_agent_referral_summary,
    list_active_branches,
    list_agent_referrals,
    list_partner_network,
)

router = APIRouter(prefix="/referrals", tags=["Referrals"])


@router.get("/branches", response_model=list[BranchOptionSchema])
def get_active_branches(
    current_user: dict = Depends(get_current_user), db: Session = Depends(get_db),
):
    if current_user.get("role") != "admin":
        require_active_agent(current_user, db)
    return list_active_branches(db)


@router.get("/my-code", response_model=AgentReferralCodeSchema)
def get_my_referral_code(
    agent: Agent = Depends(get_session_agent),
    db: Session = Depends(get_db),
):
    """
    Step 1: Agent retrieves their unique referral code, shareable link, and stats.
    """
    return get_agent_referral_summary(agent.id, db)


@router.get("/network", response_model=list[PartnerNetworkMemberSchema])
def get_partner_network(
    agent: Agent = Depends(get_session_agent),
    db: Session = Depends(get_db),
):
    """
    Partner sees the partners who joined with their code, and how many leads each has added.
    """
    return list_partner_network(agent.id, db)


@router.get("", response_model=list[ReferralResponseSchema])
def get_agent_referrals(
    agent: Agent = Depends(get_session_agent),
    db: Session = Depends(get_db),
):
    """
    Agent retrieves list of referred patients and their progression.
    """
    return list_agent_referrals(agent.id, db)


@router.post("/lead", response_model=CreatedReferralSchema)
def create_lead(
    payload: ReferralLeadCreateSchema,
    agent: Agent = Depends(get_session_agent),
    db: Session = Depends(get_db),
):
    """
    Agent registers a patient lead before they download the app.
    Prevents duplicate referrals.
    """
    if APP_ENV not in {"development", "test"} and not payload.follow_up_consent:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Confirm that the patient has agreed to referral follow-up.",
        )

    try:
        result = create_referral_lead(
            agent_id=agent.id,
            patient_name=payload.patient_name,
            patient_phone_e164=payload.patient_phone_e164,
            service_interest=payload.service_interest,
            preferred_branch_id=payload.preferred_branch_id,
            db=db,
            referral_date=payload.referral_date,
            visit_date=payload.visit_date,
            follow_up_consent=payload.follow_up_consent,
            sheet_export_consent=payload.sheet_export_consent,
        )
    except ReferralAlreadyExists as exc:
        content = {"code": "referral_already_exists", "detail": str(exc)}
        if exc.referral_id is not None:
            content["referral_id"] = str(exc.referral_id)
        return JSONResponse(content=content, status_code=status.HTTP_400_BAD_REQUEST)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    sheet_state = "not_requested"
    if payload.sheet_export_consent:
        try:
            destination = SheetDestination.configured()
        except ValueError:
            destination = None
        sheet_state = "queued" if destination else "awaiting_configuration"

    # Validate the receipt before committing the referral and its reward together.
    receipt = CreatedReferralSchema(**result, sheet_export_state=sheet_state)
    db.commit()
    return receipt


@router.get("/patient-attribution", response_model=PatientAttributionSchema, response_model_exclude_unset=True)
def get_patient_attribution(
    patient: Patient = Depends(get_session_patient),
    db: Session = Depends(get_db),
):
    """
    Patient checks which agent referred them.
    """
    referral = db.scalars(
        select(Referral).where(Referral.patient_user_id == patient.user_id)
    ).first()

    if not referral:
        return {"has_referral": False, "message": "Direct sign up without referral"}

    agent = db.get(Agent, referral.referring_agent_id)
    return {
        "has_referral": True,
        "referring_agent_code": agent.agent_code if agent else "UNKNOWN",
        "status": referral.status,
        "converted_at": referral.converted_at.isoformat() if referral.converted_at else None,
    }
