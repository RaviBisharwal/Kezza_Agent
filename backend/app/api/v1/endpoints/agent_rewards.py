import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.agent import Agent
from app.schemas.single_line_text import SingleLineText
from app.services.access_control import get_session_agent
from app.services.admin_service import list_admin_agents
from app.services.agent_points import PointResetConflict, point_cycle_snapshot, reset_point_cycle
from app.services.agent_reward_service import (
    MAX_MANUAL_POINTS,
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
    points: int = Field(strict=True, gt=0, le=MAX_MANUAL_POINTS)
    reason: SingleLineText = Field(min_length=3, max_length=255)


class ResetPointCycle(RequestId):
    reason: SingleLineText = Field(min_length=3, max_length=255)
    expected_current_hundredths: int = Field(strict=True, gt=0, le=9_000_000_000_000_000)
    expected_version: int = Field(strict=True, ge=0, le=2_147_483_647)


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


@admin_router.get("/agents/point-cycles")
def agent_point_cycles(
    query: SingleLineText | None = Query(default=None, max_length=150),
    offset: int = Query(default=0, ge=0, le=50_000),
    limit: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """One page of referral agents, each with the points in their current cycle."""
    agents = list_admin_agents(db, query=query, offset=offset, limit=limit)
    return [{**agent, "point_cycle": point_cycle_snapshot(uuid.UUID(agent["agent_id"]), db)} for agent in agents]


@admin_router.get("/agents/{agent_id}/point-cycle")
def agent_point_cycle(agent_id: uuid.UUID, db: Session = Depends(get_db)):
    if db.get(Agent, agent_id) is None:
        raise HTTPException(404, "Referral agent not found")
    return point_cycle_snapshot(agent_id, db, history=True)


@admin_router.post("/agents/{agent_id}/point-cycle/reset")
def manual_point_cycle_reset(
    agent_id: uuid.UUID, payload: ResetPointCycle,
    admin: dict = Depends(get_current_admin), db: Session = Depends(get_db),
):
    try:
        return reset_point_cycle(agent_id, uuid.UUID(admin["id"]), payload.request_id, payload.reason,
                                 payload.expected_current_hundredths, payload.expected_version, db)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except PointResetConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "This reset overlaps another request. Refresh and try again.") from exc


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
