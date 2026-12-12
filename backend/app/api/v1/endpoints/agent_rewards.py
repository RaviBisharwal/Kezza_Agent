import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.agent import Agent
from app.schemas.single_line_text import SingleLineText
from app.services.access_control import get_session_agent
from app.services.agent_reward_service import (
    claim_agent_reward,
    get_agent_rewards,
    grant_agent_points,
    list_reward_claims,
    list_treatment_reviews,
    review_treatment,
    settle_reward_claim,
)
from app.services.auth_service import get_current_admin


admin_router = APIRouter(prefix="/rewards")
agent_router = APIRouter(prefix="/agent/rewards")


class RequestId(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: uuid.UUID


class GrantPoints(RequestId):
    points: int = Field(strict=True, gt=0, le=2_147_483_647)
    reason: SingleLineText = Field(min_length=3, max_length=255)


class TreatmentReview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["approve", "reject"]
    approved_amount_minor_units: int | None = Field(default=None, strict=True, gt=0, le=2_147_483_647)
    reason: SingleLineText | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def validate_decision_amount(self):
        if self.decision == "approve" and self.approved_amount_minor_units is None:
            raise ValueError("Enter the amount to approve")
        if self.decision == "reject" and self.approved_amount_minor_units is not None:
            raise ValueError("Leave the approved amount blank when rejecting a treatment")
        return self


class ClaimSettlement(RequestId):
    kind: Literal["cash", "treatment"]
    amount_minor_units: int = Field(strict=True, gt=0, le=2_147_483_647)
    reference: SingleLineText = Field(min_length=1, max_length=100)


@agent_router.get("")
def agent_rewards_summary(
    agent: Agent = Depends(get_session_agent), db: Session = Depends(get_db),
):
    return get_agent_rewards(agent.id, db)


@agent_router.post("/claims")
def claim_agent_rewards(
    payload: RequestId, agent: Agent = Depends(get_session_agent), db: Session = Depends(get_db),
):
    try:
        return claim_agent_reward(agent.id, payload.request_id, db)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@admin_router.get("/treatments")
def treatment_reviews(
    status: Literal["pending", "approved", "rejected", "refunded", "all"] = "pending",
    _: dict = Depends(get_current_admin), db: Session = Depends(get_db),
):
    return list_treatment_reviews(db, status)


@admin_router.post("/treatments/{review_id}/review")
def record_treatment_review(
    review_id: uuid.UUID, payload: TreatmentReview,
    admin: dict = Depends(get_current_admin), db: Session = Depends(get_db),
):
    try:
        return review_treatment(
            review_id, uuid.UUID(admin["id"]), payload.approved_amount_minor_units, payload.reason, db,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@admin_router.post("/agents/{agent_id}/points")
def grant_agent_reward_points(
    agent_id: uuid.UUID, payload: GrantPoints,
    admin: dict = Depends(get_current_admin), db: Session = Depends(get_db),
):
    try:
        return grant_agent_points(
            agent_id, uuid.UUID(admin["id"]), payload.points, payload.reason, payload.request_id, db,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@admin_router.get("/claims")
def admin_reward_claims(_: dict = Depends(get_current_admin), db: Session = Depends(get_db)):
    return list_reward_claims(db)


@admin_router.post("/claims/{claim_id}/settlements")
def record_claim_settlement(
    claim_id: uuid.UUID, payload: ClaimSettlement,
    admin: dict = Depends(get_current_admin), db: Session = Depends(get_db),
):
    try:
        return settle_reward_claim(
            claim_id, uuid.UUID(admin["id"]), payload.kind, payload.amount_minor_units,
            payload.reference, payload.request_id, db,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
