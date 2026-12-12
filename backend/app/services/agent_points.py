"""Audit and track the points shown in an agent's current 100,000-point cycle."""

from datetime import timezone
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models.agent import Agent
from app.models.agent_point_reset import AgentPointReset
from app.models.agent_reward import AgentRewardCredit, AgentTreatmentReview
from app.models.commission import CommissionLedger
from app.models.payment import Payment
from app.models.user import User
from app.services.domain_audit import record_domain_event

THRESHOLD_HUNDREDTHS = 100_000 * 100


class PointResetConflict(ValueError):
    pass


def tracked_treatment_commissions(agent_id: UUID):
    """Count each eligible verified treatment once, even with duplicate historical ledger entries."""
    approved = CommissionLedger.status.in_(["approved", "paid"])
    legacy_review = select(AgentTreatmentReview.id).where(AgentTreatmentReview.id == Payment.id).exists()
    ranked = (
        select(
            CommissionLedger.id.label("commission_id"), CommissionLedger.status,
            Payment.amount_minor_units.label("point_hundredths"),
            func.row_number().over(
                partition_by=Payment.id,
                order_by=(case((approved, 0), else_=1), CommissionLedger.created_at, CommissionLedger.id),
            ).label("rank"),
        )
        .join(Payment, Payment.id == CommissionLedger.payment_id)
        .where(
            CommissionLedger.agent_id == agent_id, CommissionLedger.reversal_of_id.is_(None),
            CommissionLedger.status.in_(["pending", "approved", "paid"]),
            Payment.status == "verified", Payment.currency == "INR", Payment.amount_minor_units > 0,
            func.coalesce(CommissionLedger.referral_id, Payment.referral_id).is_not(None),
            ~legacy_review,
        )
        .subquery()
    )
    return select(ranked.c.commission_id, ranked.c.status, ranked.c.point_hundredths).where(ranked.c.rank == 1)


def commission_point_totals(agent_id: UUID, db: Session) -> tuple[int, int]:
    tracked = tracked_treatment_commissions(agent_id).subquery()
    approved, pending = db.execute(select(
        func.coalesce(func.sum(tracked.c.point_hundredths).filter(tracked.c.status.in_(["approved", "paid"])), 0),
        func.coalesce(func.sum(tracked.c.point_hundredths).filter(tracked.c.status == "pending"), 0),
    )).one()
    return int(approved), int(pending)


def _lifetime_points(agent_id: UUID):
    tracked = tracked_treatment_commissions(agent_id).subquery()
    approved = select(func.coalesce(func.sum(tracked.c.point_hundredths), 0)).where(
        tracked.c.status.in_(["approved", "paid"]),
    )
    rewards = select(func.coalesce(func.sum(AgentRewardCredit.amount_hundredths), 0)).where(
        AgentRewardCredit.agent_id == agent_id, AgentRewardCredit.reversed_at.is_(None),
    )
    return approved.scalar_subquery() + rewards.scalar_subquery()


def _lifetime_total(agent_id: UUID, db: Session) -> int:
    return int(db.scalar(select(_lifetime_points(agent_id))))


def lock_agent_point_account(agent_id: UUID, db: Session) -> bool:
    # PostgreSQL's NO KEY UPDATE serializes earnings and resets without blocking FK checks.
    return db.scalar(select(Agent.id).where(Agent.id == agent_id).with_for_update(key_share=True)) is not None


def _latest_reset_query(agent_id: UUID):
    return select(AgentPointReset).where(AgentPointReset.agent_id == agent_id).order_by(AgentPointReset.sequence.desc())


def _point_delta(total: int, latest: AgentPointReset | None) -> int:
    return total - (latest.baseline_hundredths if latest else 0)


def _serialize_reset(row: AgentPointReset) -> dict:
    created_at = row.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    return {
        "id": row.id, "kind": row.kind, "sequence": row.sequence,
        "before_hundredths": row.before_hundredths, "after_hundredths": row.after_hundredths,
        "completed_cycles": row.completed_cycles, "reason": row.reason, "actor_user_id": row.actor_user_id,
        "created_at": created_at,
    }


def point_cycle_snapshot(agent_id: UUID, db: Session, *, history: bool = False) -> dict:
    # Read the earnings and reset baseline in one PostgreSQL statement snapshot.
    latest = _latest_reset_query(agent_id).limit(1)
    baseline = latest.with_only_columns(AgentPointReset.baseline_hundredths).scalar_subquery()
    version = latest.with_only_columns(AgentPointReset.sequence).scalar_subquery()
    completed = select(func.sum(AgentPointReset.completed_cycles)).where(AgentPointReset.agent_id == agent_id)
    earnings, baseline, version, completed = map(int, db.execute(select(
        _lifetime_points(agent_id), func.coalesce(baseline, 0), func.coalesce(version, 0),
        func.coalesce(completed.scalar_subquery(), 0),
    )).one())
    delta = earnings - baseline
    outstanding_cycles, remainder = divmod(max(0, delta), THRESHOLD_HUNDREDTHS)
    snapshot = {
        "current_hundredths": remainder, "threshold_hundredths": THRESHOLD_HUNDREDTHS,
        "remaining_hundredths": THRESHOLD_HUNDREDTHS - remainder + max(0, -delta),
        "lifetime_hundredths": earnings, "completed_cycles": completed + outstanding_cycles,
        "version": version,
    }
    if history:
        resets = db.scalars(_latest_reset_query(agent_id).where(AgentPointReset.sequence <= version).limit(25)).all()
        actor_ids = {row.actor_user_id for row in resets if row.actor_user_id is not None}
        actor_names = dict(db.execute(select(User.id, User.full_name).where(User.id.in_(actor_ids))).all()) if actor_ids else {}
        snapshot["history"] = [dict(_serialize_reset(row), actor_name=actor_names.get(row.actor_user_id)) for row in resets]
    return snapshot


def _save_automatic_reset(agent_id: UUID, total: int, latest: AgentPointReset | None, db: Session) -> AgentPointReset | None:
    before = max(0, _point_delta(total, latest))
    cycles, remainder = divmod(before, THRESHOLD_HUNDREDTHS)
    if not cycles:
        return latest
    row = AgentPointReset(
        agent_id=agent_id, sequence=latest.sequence + 1 if latest else 1, kind="automatic",
        baseline_hundredths=total - remainder, before_hundredths=before,
        after_hundredths=remainder, completed_cycles=cycles,
    )
    db.add(row)
    return row


def record_completed_cycles(agent_id: UUID, db: Session) -> None:
    """Call with the agent row locked in the transaction that changes earnings."""
    db.flush()
    latest = db.scalar(_latest_reset_query(agent_id).limit(1))
    _save_automatic_reset(agent_id, _lifetime_total(agent_id, db), latest, db)


def reset_point_cycle(agent_id: UUID, actor_id: UUID, request_id: UUID, reason: str,
                      expected_current: int, expected_version: int, db: Session) -> dict:
    if not lock_agent_point_account(agent_id, db):
        raise LookupError("Referral agent not found")
    previous = db.scalar(select(AgentPointReset).where(AgentPointReset.request_id == request_id))
    if previous:
        if previous.agent_id != agent_id or previous.actor_user_id != actor_id or previous.reason != reason:
            raise PointResetConflict("This request was already used for a different reset")
        return _serialize_reset(previous)

    total = _lifetime_total(agent_id, db)
    latest = db.scalar(_latest_reset_query(agent_id).limit(1))
    current = max(0, _point_delta(total, latest)) % THRESHOLD_HUNDREDTHS
    if current != expected_current or (latest.sequence if latest else 0) != expected_version:
        raise PointResetConflict("The agent’s points changed. Review the current points before resetting.")
    if current == 0:
        raise PointResetConflict("The current point cycle is already at zero")

    latest = _save_automatic_reset(agent_id, total, latest, db)
    row = AgentPointReset(
        agent_id=agent_id, sequence=latest.sequence + 1 if latest else 1, kind="admin",
        baseline_hundredths=total, before_hundredths=current, after_hundredths=0,
        completed_cycles=0, actor_user_id=actor_id, request_id=request_id, reason=reason,
    )
    db.add(row)
    db.flush()
    record_domain_event(db, "agent.point_cycle_reset", "agent_point_reset", row.id,
                        actor_kind="admin", actor_user_id=actor_id)
    db.commit()
    return _serialize_reset(row)
