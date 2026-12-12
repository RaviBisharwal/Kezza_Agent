from uuid import UUID

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.agent import Agent
from app.models.patient import Patient
from app.models.user import WALLET_ROLES
from app.services.auth_service import get_current_user


def require_active_agent(user: dict, db: Session) -> Agent:
    if user.get("role") == "agent":
        agent = db.scalar(select(Agent).where(Agent.user_id == UUID(user["id"]), Agent.status == "active"))
        if agent is not None:
            return agent
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Active agent profile required")


def get_session_agent(user: dict = Depends(get_current_user), db: Session = Depends(get_db)) -> Agent:
    return require_active_agent(user, db)


def get_session_patient(user: dict = Depends(get_current_user), db: Session = Depends(get_db)) -> Patient:
    # Patients, and referral partners who also opened a patient wallet, can use the patient app.
    if user.get("role") in WALLET_ROLES and user.get("patient_id") is not None:
        patient = db.get(Patient, UUID(user["patient_id"]))
        if patient is not None and patient.user_id == UUID(user["id"]):
            return patient
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Patient profile required")
