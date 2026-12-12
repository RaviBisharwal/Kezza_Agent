from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.v1.endpoints.agent_rewards import agent_router as agent_rewards_router
from app.database import get_db
from app.models.agent import Agent
from app.models.patient import Patient
from app.schemas.wallet import AgentEarningsResponseSchema, PatientWalletResponseSchema
from app.services.access_control import get_session_agent, get_session_patient
from app.services.wallet_service import get_agent_earnings, get_patient_wallet

router = APIRouter(prefix="/wallet", tags=["Wallet & Commissions"])
router.include_router(agent_rewards_router)


@router.get("/patient", response_model=PatientWalletResponseSchema)
def get_patient_wallet_endpoint(
    patient: Patient = Depends(get_session_patient),
    db: Session = Depends(get_db),
):
    """
    Step 7 (Patient): Patient views earned treatment credit and reward points ledger.
    """
    return get_patient_wallet(patient.id, db)


@router.get("/agent", response_model=AgentEarningsResponseSchema)
def get_agent_earnings_endpoint(
    agent: Agent = Depends(get_session_agent),
    db: Session = Depends(get_db),
):
    """
    Step 7 (Agent): Agent views commission tier, pending/approved earnings, and commission ledger.
    """
    return get_agent_earnings(agent.id, db)
