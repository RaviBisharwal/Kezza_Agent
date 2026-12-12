"""Agent referral bonuses, treatment coins, and audited redemption of fixed blocks."""

import calendar
from collections import defaultdict
from datetime import datetime, timezone
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import case, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from app.models.agent import Agent
from app.models.agent_reward import (
    AgentRewardAllocation, AgentRewardClaim, AgentRewardCredit, AgentRewardSettlement, AgentTreatmentReview,
)
from app.models.commission import CommissionLedger
from app.models.payment import Payment
from app.models.referral import Referral
from app.models.user import User
from app.services.domain_audit import record_domain_event

# One treatment coin per approved INR; hundredths of a coin match payment paise.
CLAIM_COIN_HUNDREDTHS = 100_000 * 100
CLAIM_SHARE_PAISE = 5_000 * 100
IST = ZoneInfo("Asia/Kolkata")


def credit_expiry(earned_at: datetime) -> datetime:
    local = earned_at.astimezone(IST)
    month_index = local.year * 12 + local.month - 1 + 3
    year, zero_based_month = divmod(month_index, 12)
    month = zero_based_month + 1
    day = min(local.day, calendar.monthrange(year, month)[1])
    return local.replace(year=year, month=month, day=day).astimezone(timezone.utc)


def _utc(value: datetime) -> datetime:
    # SQLite test databases return timestamps without their UTC offset.
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _iso(value: datetime | None) -> str | None:
    return _utc(value).isoformat() if value is not None else None


def _add_credit(db, agent_id, kind, amount_hundredths, earned_at, **source):
    credit = AgentRewardCredit(
        agent_id=agent_id, kind=kind, amount_hundredths=amount_hundredths,
        created_at=earned_at, expires_at=credit_expiry(earned_at), **source,
    )
    db.add(credit)
    return credit


def add_referral_bonus(referral: Referral, db: Session) -> int:
    credit = _add_credit(db, referral.referring_agent_id, "referral", 100 * 100,
                         datetime.now(timezone.utc), referral_id=referral.id)
    return credit.amount_hundredths // 100


BACKFILL_REASON = "Back-filled: lead added before referral coins started"


def backfill_referral_bonuses(db: Session, *, apply: bool = False) -> list[dict]:
    """List leads that never received the referral bonus and, with apply, grant it once each.

    Self-referrals (a partner's own number) and leads from inactive partners are left out.
    """
    partner_user = aliased(User)
    has_bonus = select(AgentRewardCredit.id).where(AgentRewardCredit.referral_id == Referral.id).exists()
    rows = db.execute(
        select(Referral, Agent.agent_code)
        .join(Agent, Agent.id == Referral.referring_agent_id)
        .join(partner_user, partner_user.id == Agent.user_id)
        .where(~has_bonus, Agent.status == "active", Referral.patient_phone_e164 != partner_user.phone_e164)
        .order_by(Referral.created_at, Referral.id)
    ).all()
    now = datetime.now(timezone.utc)
    leads = []
    try:
        for referral, agent_code in rows:
            leads.append({"referral_id": str(referral.id), "agent_code": agent_code,
                          "lead_added": referral.created_at.date().isoformat(), "coins": 100})
            if apply:
                credit = _add_credit(db, referral.referring_agent_id, "referral", 100 * 100, now,
                                     referral_id=referral.id, reason=BACKFILL_REASON)
                db.flush()
                record_domain_event(db, "agent_reward.backfilled", "agent_reward_credit", credit.id, actor_kind="operator")
        if apply:
            db.commit()
    except IntegrityError:
        db.rollback()
        raise ValueError("A referral bonus was granted while the back-fill ran. Run the preview again.") from None
    return leads


def add_treatment_review(referral: Referral, payment: Payment, now: datetime, db: Session) -> None:
    db.add(AgentTreatmentReview(
        id=payment.id, agent_id=referral.referring_agent_id, referral_id=referral.id,
        status="pending", created_at=now,
    ))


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


def _agent_lock(agent_id: UUID, db: Session) -> Agent:
    agent = db.get(Agent, agent_id, with_for_update=True, populate_existing=True)
    if agent is None:
        raise ValueError("Agent not found")
    return agent


def check_admin(user_id: UUID, db: Session, *, super_admin: bool = False) -> None:
    user = db.get(User, user_id, populate_existing=True)
    if not user or not user.is_active or user.role != "admin" or (super_admin and not user.is_super_admin):
        raise PermissionError("Super admin access required" if super_admin else "Admin access required")


def _review_rows(db: Session, *, status=None, agent_id=None, review_id=None):
    agent_user = aliased(User)
    query = (
        select(AgentTreatmentReview, Payment, Referral.patient_name, agent_user.full_name)
        .join(Payment, Payment.id == AgentTreatmentReview.id)
        .join(Referral, Referral.id == AgentTreatmentReview.referral_id)
        .join(Agent, Agent.id == AgentTreatmentReview.agent_id)
        .join(agent_user, agent_user.id == Agent.user_id)
        .order_by(AgentTreatmentReview.created_at.desc(), AgentTreatmentReview.id.desc())
    )
    if status and status != "all":
        query = query.where(AgentTreatmentReview.status == status)
    if agent_id is not None:
        query = query.where(AgentTreatmentReview.agent_id == agent_id)
    if review_id is not None:
        query = query.where(AgentTreatmentReview.id == review_id)
    return [{
        "id": str(review.id), "agent_id": str(review.agent_id), "referral_id": str(review.referral_id),
        "patient_name": patient_name, "agent_name": agent_name, "treatment_name": payment.treatment_name,
        "collected_minor_units": payment.amount_minor_units,
        "approved_amount_minor_units": review.approved_amount_minor_units, "status": review.status,
        "created_at": _iso(review.created_at), "reviewed_at": _iso(review.reviewed_at), "reason": review.reason,
        **({"payment_reference": payment.payment_reference} if agent_id is None else {}),
    } for review, payment, patient_name, agent_name in db.execute(query)]


def list_treatment_reviews(db: Session, status: str = "pending") -> list[dict]:
    return _review_rows(db, status=status)


def review_treatment(review_id, admin_user_id, approved_amount_minor_units, reason, db):
    check_admin(admin_user_id, db)
    reason = (reason or "").strip()
    # Refunds and reviews always lock the payment before acquiring the agent lock.
    payment = db.get(Payment, review_id, with_for_update=True, populate_existing=True)
    review = db.get(AgentTreatmentReview, review_id, with_for_update=True, populate_existing=True)
    if not payment or not review:
        raise ValueError("Treatment review not found")
    if payment.status != "verified" or payment.currency != "INR":
        raise ValueError("Only verified INR payments are eligible")
    status = "approved" if approved_amount_minor_units is not None else "rejected"
    if review.status != "pending":
        if (review.status == status and review.approved_amount_minor_units == approved_amount_minor_units
                and review.reviewed_by_user_id == admin_user_id and (review.reason or "") == reason):
            return _review_rows(db, review_id=review.id)[0]
        raise ValueError("This treatment has already been reviewed")
    if len(reason) > 255 or (approved_amount_minor_units != payment.amount_minor_units and len(reason) < 3):
        raise ValueError("Give a reason of 3 to 255 characters for a correction or rejection")
    if approved_amount_minor_units is not None and (
        type(approved_amount_minor_units) is not int or not 0 < approved_amount_minor_units <= payment.amount_minor_units
    ):
        raise ValueError("Approved amount must be positive and cannot exceed the amount collected")
    _agent_lock(review.agent_id, db)
    now = datetime.now(timezone.utc)
    review.status = status
    review.approved_amount_minor_units = approved_amount_minor_units
    review.reason = reason or None
    review.reviewed_at = now
    review.reviewed_by_user_id = admin_user_id
    if status == "approved":
        _add_credit(db, review.agent_id, "treatment", approved_amount_minor_units, now, review_id=review.id)
    record_domain_event(db, f"treatment_review.{status}", "treatment_review", review.id,
                        actor_kind="admin", actor_user_id=admin_user_id)
    db.commit()
    return _review_rows(db, review_id=review_id)[0]


def reverse_treatment_rewards(payment_id, now, db):
    """Called in the refund transaction with its payment row already locked."""
    review = db.get(AgentTreatmentReview, payment_id, with_for_update=True, populate_existing=True)
    if review is None:
        return
    _agent_lock(review.agent_id, db)
    review.status = "refunded"
    credit = db.scalar(select(AgentRewardCredit).where(AgentRewardCredit.review_id == review.id))
    if credit is not None:
        credit.reversed_at = now
        db.execute(update(AgentRewardClaim).where(
            AgentRewardClaim.id.in_(select(AgentRewardAllocation.claim_id).where(AgentRewardAllocation.credit_id == credit.id))
        ).values(status="reconciliation_required"))


def _credit_rows(agent_id, db):
    return db.execute(
        select(AgentRewardCredit, func.coalesce(func.sum(AgentRewardAllocation.amount_hundredths), 0))
        .outerjoin(AgentRewardAllocation, AgentRewardAllocation.credit_id == AgentRewardCredit.id)
        .where(AgentRewardCredit.agent_id == agent_id)
        .group_by(AgentRewardCredit.id)
        .order_by(AgentRewardCredit.expires_at, AgentRewardCredit.created_at, AgentRewardCredit.id)
    ).all()


def _credit_data(credit, used, now):
    remaining = credit.amount_hundredths - int(used)
    if credit.reversed_at:
        status = "reversed"
    elif remaining == 0:
        status = "claimed"
    elif _utc(credit.expires_at) <= now:
        status = "expired"
    else:
        status = "active"
    return {
        "id": str(credit.id), "kind": credit.kind, "amount_hundredths": credit.amount_hundredths,
        "remaining_hundredths": remaining if status == "active" else 0, "consumed_hundredths": int(used),
        "created_at": _iso(credit.created_at), "expires_at": _iso(credit.expires_at), "status": status,
        "reason": credit.reason, "referral_id": str(credit.referral_id) if credit.referral_id else None,
        "review_id": str(credit.review_id) if credit.review_id else None,
    }


def grant_agent_points(agent_id, admin_user_id, points, reason, request_id, db):
    check_admin(admin_user_id, db, super_admin=True)
    _agent_lock(agent_id, db)
    reason = (reason or "").strip()
    if type(points) is not int or not 0 < points <= 2_147_483_647 or not 3 <= len(reason) <= 255:
        raise ValueError("Enter a positive whole point amount and a reason of 3 to 255 characters")
    credit = db.scalar(select(AgentRewardCredit).where(
        AgentRewardCredit.agent_id == agent_id, AgentRewardCredit.request_id == request_id,
    ))
    if credit:
        if (credit.amount_hundredths != points * 100 or credit.reason != reason
                or credit.granted_by_user_id != admin_user_id):
            raise ValueError("Request ID already used for a different grant")
    else:
        credit = _add_credit(db, agent_id, "manual", points * 100, datetime.now(timezone.utc),
                             request_id=request_id, granted_by_user_id=admin_user_id, reason=reason)
        db.flush()
        record_domain_event(db, "agent.points_granted", "agent_reward_credit", credit.id,
                            actor_kind="admin", actor_user_id=admin_user_id)
    db.commit()
    return _credit_data(credit, 0, datetime.now(timezone.utc))


def _claim_data(claim, settlements, *, include_references=False):
    cash_paid = sum(s.amount_minor_units for s in settlements if s.kind == "cash")
    treatment_used = sum(s.amount_minor_units for s in settlements if s.kind == "treatment")
    on_hold = claim.status == "reconciliation_required"
    return {
        "id": str(claim.id), "agent_id": str(claim.agent_id), "status": claim.status,
        "cash_minor_units": claim.cash_minor_units, "treatment_credit_minor_units": claim.treatment_credit_minor_units,
        "consumed_coin_hundredths": claim.consumed_coin_hundredths, "created_at": _iso(claim.created_at),
        "cash_paid_minor_units": cash_paid, "treatment_credit_used_minor_units": treatment_used,
        "available_cash_minor_units": 0 if on_hold else claim.cash_minor_units - cash_paid,
        "available_treatment_credit_minor_units": 0 if on_hold else claim.treatment_credit_minor_units - treatment_used,
        "settlements": [{
            "id": str(s.id), "kind": s.kind, "amount_minor_units": s.amount_minor_units,
            "created_at": _iso(s.created_at),
            **({"reference": s.reference} if include_references else {}),
        } for s in settlements],
    }


def list_reward_claims(db, *, agent_id=None):
    stmt = (
        select(AgentRewardClaim, Agent.agent_code, User.full_name)
        .join(Agent, Agent.id == AgentRewardClaim.agent_id).join(User, User.id == Agent.user_id)
        .order_by(AgentRewardClaim.created_at.desc(), AgentRewardClaim.id.desc())
    )
    usage = select(AgentRewardSettlement).join(AgentRewardClaim).order_by(AgentRewardSettlement.created_at)
    if agent_id is not None:
        stmt = stmt.where(AgentRewardClaim.agent_id == agent_id)
        usage = usage.where(AgentRewardClaim.agent_id == agent_id)
    by_claim = defaultdict(list)
    for item in db.scalars(usage):
        by_claim[item.claim_id].append(item)
    return [
        dict(_claim_data(claim, by_claim[claim.id], include_references=agent_id is None), agent_code=code, agent_name=name)
        for claim, code, name in db.execute(stmt)
    ]


def get_agent_rewards(agent_id, db):
    if db.get(Agent, agent_id) is None:
        raise ValueError("Agent not found")
    now = datetime.now(timezone.utc)
    treatments = _review_rows(db, agent_id=agent_id)
    review_names = {item["id"]: item["patient_name"] for item in treatments}
    referral_names = {
        str(referral_id): patient_name for referral_id, patient_name in db.execute(
            select(Referral.id, Referral.patient_name).where(Referral.referring_agent_id == agent_id)
        )
    }
    credit_rows = [_credit_data(credit, used, now) for credit, used in _credit_rows(agent_id, db)]
    for item in credit_rows:
        item["patient_name"] = referral_names.get(item["referral_id"]) or review_names.get(item["review_id"])
    balances = defaultdict(int)
    expiries = []
    for credit in credit_rows:
        balances[credit["kind"]] += credit["remaining_hundredths"]
        if credit["remaining_hundredths"]:
            expiries.append(credit["expires_at"])
    tracked = tracked_treatment_commissions(agent_id).subquery()
    approved_points, pending_points = db.execute(select(
        func.coalesce(func.sum(tracked.c.point_hundredths).filter(tracked.c.status.in_(["approved", "paid"])), 0),
        func.coalesce(func.sum(tracked.c.point_hundredths).filter(tracked.c.status == "pending"), 0),
    )).one()
    lifetime_reward_points = sum(credit["amount_hundredths"] for credit in credit_rows if credit["status"] != "reversed")
    claims = list_reward_claims(db, agent_id=agent_id)
    return {
        "total_earned_points": (int(approved_points) + lifetime_reward_points) / 100,
        "treatment_points": int(approved_points) / 100,
        "pending_treatment_points": int(pending_points) / 100,
        "referral_points": balances["referral"] // 100, "manual_points": balances["manual"] // 100,
        "bonus_points": (balances["referral"] + balances["manual"]) // 100,
        "treatment_coin_hundredths": balances["treatment"], "threshold_coin_hundredths": CLAIM_COIN_HUNDREDTHS,
        "claimable_blocks": balances["treatment"] // CLAIM_COIN_HUNDREDTHS,
        "next_expiry_at": min(expiries, default=None),
        "cash_payable_minor_units": sum(item["available_cash_minor_units"] for item in claims),
        "treatment_credit_minor_units": sum(item["available_treatment_credit_minor_units"] for item in claims),
        "credits": sorted(credit_rows, key=lambda item: item["created_at"], reverse=True),
        "approved_treatment_minor_units": sum(
            item["approved_amount_minor_units"] for item in treatments if item["status"] == "approved"
        ),
        "claims": claims, "treatments": treatments,
    }


def claim_agent_reward(agent_id, request_id, db):
    agent = _agent_lock(agent_id, db)
    if agent.status != "active":
        raise PermissionError("Active agent profile required")
    existing = db.scalar(select(AgentRewardClaim).where(
        AgentRewardClaim.agent_id == agent_id, AgentRewardClaim.request_id == request_id,
    ))
    if existing:
        settlements = db.scalars(select(AgentRewardSettlement).where(AgentRewardSettlement.claim_id == existing.id)).all()
        return _claim_data(existing, settlements)
    now = datetime.now(timezone.utc)
    needed = CLAIM_COIN_HUNDREDTHS
    allocations = []
    for credit, used in _credit_rows(agent_id, db):
        if credit.kind != "treatment" or credit.reversed_at or _utc(credit.expires_at) <= now:
            continue
        available = credit.amount_hundredths - int(used)
        if available > 0:
            take = min(needed, available)
            allocations.append((credit.id, take))
            needed -= take
        if needed == 0:
            break
    if needed:
        raise ValueError("A claim requires 1,00,000 unexpired treatment coins")
    claim = AgentRewardClaim(
        agent_id=agent_id, request_id=request_id, consumed_coin_hundredths=CLAIM_COIN_HUNDREDTHS,
        cash_minor_units=CLAIM_SHARE_PAISE, treatment_credit_minor_units=CLAIM_SHARE_PAISE, created_at=now,
    )
    db.add(claim)
    db.flush()
    for credit_id, amount in allocations:
        db.add(AgentRewardAllocation(claim_id=claim.id, credit_id=credit_id, amount_hundredths=amount))
    record_domain_event(db, "agent.reward_claimed", "agent_reward_claim", claim.id,
                        actor_kind="agent", actor_user_id=agent.user_id)
    db.commit()
    return _claim_data(claim, [])


def settle_reward_claim(claim_id, admin_user_id, kind, amount_minor_units, reference, request_id, db):
    check_admin(admin_user_id, db)
    claim_agent = db.scalar(select(AgentRewardClaim.agent_id).where(AgentRewardClaim.id == claim_id))
    if claim_agent is None:
        raise ValueError("Reward claim not found")
    _agent_lock(claim_agent, db)
    claim = db.get(AgentRewardClaim, claim_id, with_for_update=True, populate_existing=True)
    reference = (reference or "").strip()
    if kind not in {"cash", "treatment"} or type(amount_minor_units) is not int or amount_minor_units <= 0:
        raise ValueError("Choose cash or treatment and enter a positive amount")
    if not 1 <= len(reference) <= 100:
        raise ValueError("Enter a receipt, invoice or transfer reference of up to 100 characters")
    settlements = list(db.scalars(select(AgentRewardSettlement).where(AgentRewardSettlement.claim_id == claim_id)))
    for usage in settlements:
        if usage.request_id == request_id:
            if (usage.admin_user_id, usage.kind, usage.amount_minor_units, usage.reference) != (
                    admin_user_id, kind, amount_minor_units, reference):
                raise ValueError("Request ID already used for a different settlement")
            return _claim_data(claim, settlements, include_references=True)
    if claim.status != "claimed":
        raise ValueError("This claim cannot be settled in its current status")
    data = _claim_data(claim, settlements)
    available = data["available_cash_minor_units"] if kind == "cash" else data["available_treatment_credit_minor_units"]
    if amount_minor_units > available:
        raise ValueError("The amount exceeds the available reward share")
    usage = AgentRewardSettlement(
        claim_id=claim_id, admin_user_id=admin_user_id, kind=kind, amount_minor_units=amount_minor_units,
        request_id=request_id, reference=reference, created_at=datetime.now(timezone.utc),
    )
    settlements.append(usage)
    db.add(usage)
    if amount_minor_units == data["available_cash_minor_units"] + data["available_treatment_credit_minor_units"]:
        claim.status = "settled"
    try:
        db.flush()
        record_domain_event(db, "reward_claim.settled", "agent_reward_settlement", usage.id,
                            actor_kind="admin", actor_user_id=admin_user_id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ValueError("That settlement request or reference has already been recorded") from exc
    return _claim_data(claim, settlements, include_references=True)
