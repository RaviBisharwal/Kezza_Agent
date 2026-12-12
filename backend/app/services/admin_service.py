import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, func, null, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from app.models.agent import Agent
from app.models.commission import CommissionLedger
from app.models.patient import Patient
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.branch import Branch
from app.models.referral import Referral
from app.models.user import WALLET_ROLES, User
from app.schemas.admin import COMMISSION_BATCH_LIMIT
from app.services.agent_points import lock_agent_point_account, record_completed_cycles
from app.services.agent_reward_service import check_admin
from app.services.domain_audit import record_domain_event
from app.services.payment_service import INR_POLICY_VERSION, POINTS_PER_RUPEE_OF_TREATMENT_CREDIT, get_referral_treatments

MAX_MANUAL_POINTS = 1_000_000


class PointsGrantConflict(ValueError):
    """The request id was already used for a different grant."""


def _date_bounds(start_date: date | None, end_date: date | None) -> tuple[datetime | None, datetime | None]:
    report_tz = ZoneInfo("Asia/Kolkata")
    start = None
    end = None
    if start_date and start_date > date.min:
        start = datetime.combine(start_date, time.min, tzinfo=report_tz).astimezone(timezone.utc)
    if end_date:
        # Convert the final instant to UTC before adding a tick so date.max works.
        end = datetime.combine(end_date, time.max, tzinfo=report_tz).astimezone(timezone.utc)
        end += timedelta(microseconds=1)
    return start, end


def _period_filters(timestamp, start: datetime | None, end: datetime | None):
    conditions = []
    if start is not None:
        conditions.append(timestamp >= start)
    if end is not None:
        conditions.append(timestamp < end)
    return conditions


def get_admin_overview(
    db: Session,
    start_date: date | None = None,
    end_date: date | None = None,
) -> dict:
    """Return live platform totals from the existing ledgers and records."""
    start, end = _date_bounds(start_date, end_date)

    def within(model):
        return _period_filters(model.created_at, start, end) if hasattr(model, "created_at") else []

    def count(model, *criteria):
        return int(db.scalar(select(func.count()).select_from(model).where(*criteria, *within(model))) or 0)

    active_patients = int(db.scalar(
        select(func.count()).select_from(Patient).where(*within(Patient))
        .join(User, User.id == Patient.user_id).where(User.is_active.is_(True))
    ) or 0)
    # Coins returned from a reversed bill are not new coins, and a reversed redemption is not counted as redeemed.
    issued_points = int(db.scalar(select(func.coalesce(func.sum(PointsLedger.points), 0)).where(PointsLedger.policy_version == INR_POLICY_VERSION, PointsLedger.points > 0, PointsLedger.event_type != "redemption_reversal", *within(PointsLedger))) or 0)
    returned = aliased(PointsLedger)
    still_redeemed = ~select(returned.id).where(returned.reversal_of_id == PointsLedger.id).exists()
    redeemed_points = int(db.scalar(select(func.coalesce(func.sum(-PointsLedger.points), 0)).where(PointsLedger.policy_version == INR_POLICY_VERSION, PointsLedger.event_type == "redemption", PointsLedger.points < 0, still_redeemed, *within(PointsLedger))) or 0)
    available_points = int(db.scalar(select(func.coalesce(func.sum(PointsLedger.points), 0)).where(PointsLedger.policy_version == INR_POLICY_VERSION, *within(PointsLedger))) or 0)
    commission_rows = db.execute(
        select(CommissionLedger.status, Payment.currency, func.count(), func.sum(CommissionLedger.amount_minor_units))
        .join(Payment, Payment.id == CommissionLedger.payment_id)
        .where(Payment.status == "verified", *within(CommissionLedger))
        .group_by(CommissionLedger.status, Payment.currency)
    ).all()
    inr_commissions = {
        status: int(amount)
        for status, currency, _, amount in commission_rows
        if currency == "INR"
    }
    pending_count = sum(int(count) for status, _, count, _ in commission_rows if status == "pending")
    total_agents = count(Agent)
    active_agents = count(Agent, Agent.status == "active")
    total_referrals = count(Referral)
    conversion_filters = [Referral.status == "converted", *_period_filters(Referral.converted_at, start, end)]
    converted_referrals = int(db.scalar(select(func.count()).select_from(Referral).where(*conversion_filters)) or 0)
    verified_period = _period_filters(func.coalesce(Payment.verified_at, Payment.created_at), start, end)
    verified_revenue = db.scalar(
        select(func.coalesce(func.sum(Payment.amount_minor_units), 0))
        .where(Payment.status == "verified", Payment.currency == "INR", *verified_period)
    )
    return {
        "patients": count(Patient),
        "active_patients": active_patients,
        "active_agents": active_agents,
        "total_agents": total_agents,
        "inactive_agents": max(total_agents - active_agents, 0),
        "total_referrals": total_referrals,
        "successful_conversions": converted_referrals,
        "pending_commissions": pending_count,
        "pending_commission_minor_units": inr_commissions.get("pending", 0),
        "active_branches": count(Branch, Branch.is_active.is_(True)),
        "open_referrals": count(Referral, Referral.status.in_(["registered", "contacted", "consultation_booked"])),
        "loyalty_points_issued": issued_points,
        "loyalty_points_redeemed": redeemed_points,
        "loyalty_points_available": available_points,
        "approved_commissions_minor_units": inr_commissions.get("approved", 0),
        "paid_commissions_minor_units": inr_commissions.get("paid", 0),
        "verified_payments_minor_units": int(verified_revenue or 0),
        "currency": "INR",
    }


def list_admin_referrals(db: Session) -> list[dict]:
    rows = db.execute(
        select(Referral, Agent.agent_code, User.full_name, Branch.name, User.phone_e164)
        .join(Agent, Agent.id == Referral.referring_agent_id)
        .join(User, User.id == Agent.user_id)
        .outerjoin(Branch, Branch.id == Referral.preferred_branch_id)
        .order_by(Referral.created_at.desc(), Referral.id.desc())
        .limit(200)
    ).all()
    treatments = get_referral_treatments([ref.id for ref, *_ in rows], db)
    phones = {ref.patient_phone_e164 for ref, *_ in rows}
    partner_phones = set(db.scalars(
        select(User.phone_e164).where(User.phone_e164.in_(phones), User.role == "agent")
    )) if phones else set()
    return [{
        "referral_id": str(ref.id), "patient_name": ref.patient_name,
        "patient_phone_e164": ref.patient_phone_e164, "status": ref.status,
        "service_interest": ref.service_interest, "agent_code": code,
        "agent_name": agent_name, "branch_name": branch_name,
        "branch_id": str(ref.preferred_branch_id) if ref.preferred_branch_id else None,
        "referral_date": ref.referral_date.isoformat(),
        "visit_date": ref.visit_date.isoformat() if ref.visit_date else None,
        "treatment": treatments.get(ref.id),
        "created_at": ref.created_at.isoformat() if ref.created_at else "",
        # The referring partner's own number: the treatment goes to their patient wallet without commission.
        "self_referral": ref.patient_phone_e164 == partner_phone,
        "patient_is_partner": ref.patient_phone_e164 in partner_phones,
    } for ref, code, agent_name, branch_name, partner_phone in rows]


def create_branch(code: str, name: str, city: str, db: Session, *, admin_user_id: uuid.UUID) -> dict:
    check_admin(admin_user_id, db)
    branch = Branch(code=code, name=name, city=city)
    db.add(branch)
    try:
        db.flush()
        record_domain_event(db, "branch.created", "branch", branch.id, actor_kind="admin", actor_user_id=admin_user_id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", "")
        if constraint == "branches_code_key" or "UNIQUE constraint failed: branches.code" in str(exc.orig):
            raise ValueError("A branch with this code already exists.") from exc
        raise
    return {"branch_id": str(branch.id), "code": branch.code, "name": branch.name, "city": branch.city}


def assign_referral_branch(
    referral_id: uuid.UUID, branch_id: uuid.UUID | None, db: Session, *, admin_user_id: uuid.UUID,
) -> dict | None:
    check_admin(admin_user_id, db)
    referral = db.get(Referral, referral_id, with_for_update=True, populate_existing=True)
    if referral is None:
        return None
    branch = db.get(Branch, branch_id) if branch_id is not None else None
    if branch_id is not None and (branch is None or not branch.is_active):
        raise ValueError("Choose an active branch.")
    if branch_id != referral.preferred_branch_id:
        referral.preferred_branch_id = branch_id
        record_domain_event(db, "referral.branch_assigned", "referral", referral.id,
                            actor_kind="admin", actor_user_id=admin_user_id)
        db.commit()
    return {"referral_id": str(referral.id), "branch_id": str(branch_id) if branch_id else None,
            "branch_name": branch.name if branch else None}


def edit_referral_record(
    referral_id: uuid.UUID, *, patient_name: str, service_interest: str | None, visit_date: date | None,
    branch_id: uuid.UUID | None, admin_user_id: uuid.UUID, db: Session,
) -> dict:
    check_admin(admin_user_id, db)
    referral = db.get(Referral, referral_id, with_for_update=True, populate_existing=True)
    if referral is None:
        raise LookupError("Referral not found.")
    branch = db.get(Branch, branch_id) if branch_id is not None else None
    if branch_id is not None and branch_id != referral.preferred_branch_id and (branch is None or not branch.is_active):
        raise ValueError("Choose an active branch.")

    if (referral.patient_name, referral.service_interest, referral.visit_date, referral.preferred_branch_id) != (
        patient_name, service_interest, visit_date, branch_id,
    ):
        referral.patient_name = patient_name
        referral.service_interest = service_interest
        referral.visit_date = visit_date
        referral.preferred_branch_id = branch_id
        record_domain_event(db, "referral.edited", "referral", referral.id,
                            actor_kind="admin", actor_user_id=admin_user_id)
        db.commit()
    return {
        "referral_id": str(referral.id), "patient_name": patient_name, "service_interest": service_interest,
        "visit_date": visit_date.isoformat() if visit_date else None,
        "branch_id": str(branch_id) if branch_id else None, "branch_name": branch.name if branch else None,
    }


def list_admin_agents(db: Session, *, query: str | None = None, offset: int = 0, limit: int = 500) -> list[dict]:
    stmt = (select(Agent.id, Agent.agent_code, Agent.status, User.full_name)
            .join(User, User.id == Agent.user_id))
    if query:
        stmt = stmt.where(or_(User.full_name.icontains(query, autoescape=True), Agent.agent_code.icontains(query, autoescape=True)))
    rows = db.execute(
        stmt.order_by(User.full_name.asc(), Agent.agent_code.asc()).offset(offset).limit(limit)
    ).all()
    return [{"agent_id": str(agent_id), "agent_code": code, "status": status, "full_name": name}
            for agent_id, code, status, name in rows]


def list_branch_financials(
    db: Session,
    start_date: date | None = None,
    end_date: date | None = None,
    agent_id: uuid.UUID | None = None,
    treatment: str | None = None,
) -> list[dict]:
    start, end = _date_bounds(start_date, end_date)
    payment_filters = [
        Payment.status == "verified",
        Payment.currency == "INR",
        *_period_filters(func.coalesce(Payment.verified_at, Payment.created_at), start, end),
    ]
    treatment = treatment.strip() if treatment else None
    if treatment:
        payment_filters.append(Payment.treatment_name.icontains(treatment, autoescape=True))
    if agent_id:
        payment_filters.append(
            or_(
                Payment.referral_id.in_(select(Referral.id).where(Referral.referring_agent_id == agent_id)),
                and_(
                    Payment.referral_id.is_(None),
                    Payment.patient_id.in_(
                        select(Patient.id).join(Referral, Referral.patient_user_id == Patient.user_id)
                        .where(Referral.referring_agent_id == agent_id)
                    ),
                ),
            )
        )
    payments = {
        branch_id: (int(count), int(revenue))
        for branch_id, count, revenue in db.execute(
            select(Payment.branch_id, func.count(Payment.id), func.sum(Payment.amount_minor_units))
            .where(*payment_filters).group_by(Payment.branch_id)
        )
    }
    referral_filters = _period_filters(Referral.created_at, start, end)
    if agent_id:
        referral_filters.append(Referral.referring_agent_id == agent_id)
    if treatment:
        referral_filters.append(Referral.service_interest.icontains(treatment, autoescape=True))
    referral_counts = {
        branch_id: (int(count), int(conversions))
        for branch_id, count, conversions in db.execute(
            select(Referral.preferred_branch_id, func.count(), func.count().filter(Referral.status == "converted"))
            .where(*referral_filters).group_by(Referral.preferred_branch_id)
        )
    }
    patient_branch = func.coalesce(Patient.preferred_branch_id, Referral.preferred_branch_id)
    patient_filters = _period_filters(Patient.created_at, start, end)
    if agent_id:
        patient_filters.append(Referral.referring_agent_id == agent_id)
    if treatment:
        patient_filters.append(Referral.service_interest.icontains(treatment, autoescape=True))
    patients = {
        branch_id: int(count)
        for branch_id, count in db.execute(
            select(patient_branch, func.count()).select_from(Patient)
            .outerjoin(Referral, Referral.patient_user_id == Patient.user_id)
            .where(*patient_filters).group_by(patient_branch)
        )
    }

    commissions = {}
    for branch_id, status, count, amount in db.execute(
        select(Payment.branch_id, CommissionLedger.status, func.count(), func.sum(CommissionLedger.amount_minor_units))
        .select_from(CommissionLedger).join(Payment, Payment.id == CommissionLedger.payment_id)
        .where(*payment_filters).group_by(Payment.branch_id, CommissionLedger.status)
    ):
        commissions.setdefault(branch_id, {})[status] = (int(count), int(amount))

    issued_points = {
        branch_id: int(points)
        for branch_id, points in db.execute(
            select(Payment.branch_id, func.sum(PointsLedger.points)).select_from(PointsLedger)
            .join(Payment, Payment.id == PointsLedger.payment_id)
            .where(PointsLedger.policy_version == INR_POLICY_VERSION, PointsLedger.points > 0, *payment_filters)
            .group_by(Payment.branch_id)
        )
    }

    branches = [
        (branch.id, branch.code, branch.name, branch.city, branch.is_active)
        for branch in db.scalars(select(Branch).order_by(Branch.name, Branch.code))
    ]
    if None in payments or None in referral_counts or None in patients:
        branches.append((None, "UNASSIGNED", "Unassigned", "", False))

    result = []
    for branch_id, code, name, city, is_active in branches:
        referrals, conversions = referral_counts.get(branch_id, (0, 0))
        payment_count, revenue = payments.get(branch_id, (0, 0))
        commission_totals = commissions.get(branch_id, {})
        pending_count, pending_amount = commission_totals.get("pending", (0, 0))
        result.append({
            "branch_id": str(branch_id) if branch_id else "unassigned", "code": code, "name": name,
            "city": city, "is_active": is_active, "verified_payments": payment_count,
            "registered_patients": patients.get(branch_id, 0), "referrals_received": referrals,
            "successful_conversions": conversions,
            "conversion_percent": round((conversions / referrals) * 100, 1) if referrals else 0,
            "verified_revenue_minor_units": revenue,
            "commission_generated_minor_units": sum(amount for _, amount in commission_totals.values()),
            "commission_paid_minor_units": commission_totals.get("paid", (0, 0))[1],
            "pending_approvals": pending_count,
            "pending_commission_minor_units": pending_amount,
            "patient_loyalty_points_issued": issued_points.get(branch_id, 0),
            "currency": "INR",
        })
    return result


def _payment_recorded_at():
    return func.coalesce(Payment.verified_at, Payment.created_at)


def _utc_timestamp(value: datetime) -> str:
    # SQLite returns UTC timestamps without an offset.
    timestamp = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    return timestamp.isoformat()


def search_patients(query: str, db: Session) -> list[dict]:
    """Show recent treatments by default, or find wallets and treated referrals by name or phone."""
    term = query.strip()
    if term and len(term) < 2:
        raise ValueError("Search using at least two letters or digits")

    # A payment belongs to a wallet after signup, otherwise to its referral.
    pending_referral = case((Payment.patient_id.is_(None), Payment.referral_id))
    verified = Payment.status == "verified"
    activity = (
        select(
            Payment.patient_id,
            pending_referral.label("pending_referral_id"),
            func.count().label("treatment_count"),
            func.max(_payment_recorded_at()).label("latest_treatment_at"),
            func.sum(Payment.amount_minor_units).filter(verified, Payment.currency == "INR").label("paid_minor_units"),
            func.sum(Payment.patient_coins).filter(verified, Payment.patient_id.is_(None)).label("pending_coins"),
        )
        .where(Payment.status.in_(["verified", "refunded"]))
        .group_by(Payment.patient_id, pending_referral)
        .subquery()
    )

    fields = [activity.c.treatment_count, activity.c.latest_treatment_at, activity.c.paid_minor_units, activity.c.pending_coins]
    registered = (
        select(Patient.id.label("patient_id"), Referral.id.label("referral_id"), User.full_name, User.phone_e164, *fields,
               Agent.agent_code.label("agent_code"), Patient.created_at.label("joined_at"))
        .join(User, User.id == Patient.user_id)
        .outerjoin(Agent, Agent.user_id == User.id)
        .outerjoin(Referral, Referral.patient_user_id == Patient.user_id)
        .outerjoin(activity, activity.c.patient_id == Patient.id)
        .where(User.role.in_(WALLET_ROLES), User.is_active.is_(True))
    )
    pending = (
        select(null().label("patient_id"), Referral.id, Referral.patient_name, Referral.patient_phone_e164, *fields,
               null().label("agent_code"), Referral.created_at.label("joined_at"))
        .join(activity, activity.c.pending_referral_id == Referral.id)
        .where(Referral.patient_user_id.is_(None))
    )
    if term:
        digits = "".join(char for char in term if char.isascii() and char.isdigit())
        phone_term = digits if len(digits) >= 2 and all(char in "0123456789+ -()." for char in term) else term
        registered = registered.where(or_(User.full_name.icontains(term, autoescape=True),
                                         Referral.patient_name.icontains(term, autoescape=True),
                                         User.phone_e164.contains(phone_term, autoescape=True)))
        pending = pending.where(or_(Referral.patient_name.icontains(term, autoescape=True),
                                     Referral.patient_phone_e164.contains(phone_term, autoescape=True)))

    people = registered.union_all(pending).subquery()
    rows = db.execute(select(people).order_by(
        people.c.latest_treatment_at.desc().nulls_last(), people.c.joined_at.desc().nulls_last(), people.c.full_name,
        people.c.patient_id, people.c.referral_id,
    ).limit(50)).all()

    patient_ids = [row.patient_id for row in rows if row.patient_id is not None]
    balances = {
        patient_id: int(points)
        for patient_id, points in db.execute(
            select(PointsLedger.patient_id, func.sum(PointsLedger.points))
            .where(PointsLedger.patient_id.in_(patient_ids), PointsLedger.policy_version == INR_POLICY_VERSION)
            .group_by(PointsLedger.patient_id)
        )
    } if patient_ids else {}

    return [{
        "patient_id": str(row.patient_id) if row.patient_id else None,
        "referral_id": str(row.referral_id) if row.referral_id else None,
        "full_name": row.full_name,
        "phone_e164": row.phone_e164,
        "total_points": balances.get(row.patient_id, 0),
        "credit_minor_units": balances.get(row.patient_id, 0) * 100 // POINTS_PER_RUPEE_OF_TREATMENT_CREDIT,
        "treatment_paid_minor_units": int(row.paid_minor_units or 0),
        "pending_treatment_coins": int(row.pending_coins or 0),
        "treatment_count": int(row.treatment_count or 0),
        "wallet_status": "active" if row.patient_id else "pending_signup",
        "agent_code": row.agent_code,
        "latest_treatment_at": _utc_timestamp(row.latest_treatment_at) if row.latest_treatment_at else None,
    } for row in rows]


def list_patient_treatments(db: Session, *, patient_id: uuid.UUID | None, referral_id: uuid.UUID | None) -> list[dict]:
    if referral_id is not None:
        referral = db.get(Referral, referral_id)
        if referral is None:
            raise LookupError("Patient referral not found.")
        if referral.patient_user_id is not None:
            patient_id = db.scalar(select(Patient.id).where(Patient.user_id == referral.patient_user_id))
            if patient_id is None:
                raise LookupError("Patient wallet not found.")

    if patient_id is not None:
        active_wallet = db.scalar(select(Patient.id).join(User, User.id == Patient.user_id)
                                  .where(Patient.id == patient_id, User.role.in_(WALLET_ROLES), User.is_active.is_(True)))
        if active_wallet is None:
            raise LookupError("Patient wallet not found.")
        owner = Payment.patient_id == patient_id
    else:
        owner = and_(Payment.referral_id == referral_id, Payment.patient_id.is_(None))

    issued = select(func.sum(PointsLedger.points)).where(
        PointsLedger.patient_id == Payment.patient_id,
        PointsLedger.payment_id == Payment.id,
        PointsLedger.policy_version == INR_POLICY_VERSION,
        PointsLedger.event_type == "treatment_reward",
        PointsLedger.points > 0,
    ).correlate(Payment).scalar_subquery()
    recorded_at = _payment_recorded_at()
    rows = db.execute(select(Payment, issued, recorded_at)
                      .where(owner, Payment.status.in_(["verified", "refunded"]))
                      .order_by(recorded_at.desc(), Payment.id.desc()).limit(50))

    treatments = []
    for payment, points, timestamp in rows:
        coins = int(points or 0)
        if payment.status == "refunded":
            credit_status = "refunded"
        else:
            if payment.patient_id is None:
                coins = int(payment.patient_coins or 0)
            credit_status = ("credited" if payment.patient_id else "pending_signup") if coins else "none"
        treatments.append({
            "payment_id": str(payment.id), "treatment_name": payment.treatment_name,
            "amount_minor_units": payment.amount_minor_units, "currency": payment.currency, "status": payment.status,
            "credit_status": credit_status, "patient_coins": coins, "recorded_at": _utc_timestamp(timestamp),
        })
    return treatments


def list_pending_commissions(db: Session) -> list[dict]:
    """List at most COMMISSION_BATCH_LIMIT pending commissions with the context admins need."""
    agent_user = aliased(User)
    patient_user = aliased(User)
    rows = db.execute(
        select(
            CommissionLedger,
            Agent.agent_code,
            agent_user.full_name,
            agent_user.phone_e164,
            func.coalesce(Referral.patient_name, patient_user.full_name),
            func.coalesce(Referral.patient_phone_e164, patient_user.phone_e164),
            Payment.treatment_name,
            Payment.currency,
            Payment.amount_minor_units,
            _payment_recorded_at(),
            Branch.name,
        )
        .join(Agent, Agent.id == CommissionLedger.agent_id)
        .join(agent_user, agent_user.id == Agent.user_id)
        .join(Payment, Payment.id == CommissionLedger.payment_id)
        .outerjoin(Patient, Patient.id == Payment.patient_id)
        .outerjoin(patient_user, patient_user.id == Patient.user_id)
        .outerjoin(Referral, Referral.id == func.coalesce(CommissionLedger.referral_id, Payment.referral_id))
        .outerjoin(Branch, Branch.id == Payment.branch_id)
        .where(CommissionLedger.status == "pending", Payment.status == "verified")
        .order_by(CommissionLedger.created_at.asc(), CommissionLedger.id.asc())
        .limit(COMMISSION_BATCH_LIMIT)
    ).all()

    return [
        {
            "commission_id": str(commission.id),
            "agent_name": agent_name,
            "agent_phone_e164": agent_phone,
            "agent_code": agent_code,
            "patient_name": patient_name or "Patient unavailable",
            "patient_phone_e164": patient_phone or "",
            "treatment_name": treatment_name,
            "treatment_amount_minor_units": treatment_amount,
            "collected_at": _utc_timestamp(collected_at),
            "branch_name": branch_name,
            "amount_minor_units": commission.amount_minor_units,
            "currency": currency,
            "tier_name": commission.tier_name or "Legacy tier",
            "tier_percent": float(commission.tier_percent),
            "created_at": commission.created_at.isoformat()
            if commission.created_at
            else "",
        }
        for (
            commission,
            agent_code,
            agent_name,
            agent_phone,
            patient_name,
            patient_phone,
            treatment_name,
            currency,
            treatment_amount,
            collected_at,
            branch_name,
        ) in rows
    ]


def approve_commission(
    commission_id: uuid.UUID,
    admin_user_id: uuid.UUID,
    db: Session,
    *,
    expected_amount_minor_units: int | None = None,
) -> dict:
    """Approve a pending commission after locking its payment and ledger row."""
    try:
        check_admin(admin_user_id, db)
        payment_id = db.scalar(select(CommissionLedger.payment_id).where(CommissionLedger.id == commission_id))
        if payment_id is None:
            raise ValueError("Commission not found")

        payment = db.scalar(
            select(Payment).where(Payment.id == payment_id)
            .with_for_update().execution_options(populate_existing=True)
        )
        commission = db.scalar(
            select(CommissionLedger).where(CommissionLedger.id == commission_id)
            .with_for_update().execution_options(populate_existing=True)
        )
        if not payment or not commission:
            raise ValueError("Commission or payment not found")
        if commission.status != "pending":
            raise ValueError("Only pending commissions can be approved")
        if payment.status != "verified":
            raise ValueError("Commission payment is not verified")
        if expected_amount_minor_units is not None and commission.amount_minor_units != expected_amount_minor_units:
            raise ValueError("The commission amount changed. Refresh and review it again before approving.")

        lock_agent_point_account(commission.agent_id, db)
        commission.status = "approved"
        commission.approved_at = datetime.now(timezone.utc)
        commission.approved_by_user_id = admin_user_id
        record_completed_cycles(commission.agent_id, db)
        record_domain_event(db, "commission.approved", "commission", commission.id,
                            actor_kind="admin", actor_user_id=admin_user_id)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {
        "commission_id": str(commission.id),
        "status": commission.status,
        "approved_at": commission.approved_at.isoformat(),
        "approved_by_user_id": str(admin_user_id),
    }


def _approve_each(
    items: list[tuple[uuid.UUID, int | None]],
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Approve each commission on its own, so one that has changed does not hold up the rest."""
    approved_ids = []
    failed_ids = []
    for commission_id, expected_amount in items:
        try:
            result = approve_commission(
                commission_id, admin_user_id, db, expected_amount_minor_units=expected_amount,
            )
            approved_ids.append(result["commission_id"])
        except (ValueError, IntegrityError):
            failed_ids.append(str(commission_id))

    return {
        "approved_count": len(approved_ids),
        "failed_count": len(failed_ids),
        "approved_commission_ids": approved_ids,
        "failed_commission_ids": failed_ids,
        "approved_by_user_id": str(admin_user_id),
    }


def approve_reviewed_commissions(
    reviewed: list[tuple[uuid.UUID, int]],
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Approve exactly the commissions an administrator reviewed, each at the amount they saw.

    A commission that was approved, refunded or re-priced since the review is
    skipped and reported as failed instead of being approved unseen.
    """
    return _approve_each(list(reviewed), admin_user_id, db)


def pending_commission_ids(db: Session) -> list[uuid.UUID]:
    return list(db.scalars(
        select(CommissionLedger.id)
        .join(Payment, Payment.id == CommissionLedger.payment_id)
        .where(CommissionLedger.status == "pending", Payment.status == "verified")
        .order_by(CommissionLedger.created_at.asc(), CommissionLedger.id.asc())
    ))


def pending_commission_totals(db: Session) -> dict[str, tuple[int, int]]:
    """Count and total (in minor units) of every pending commission, by currency."""
    rows = db.execute(
        select(Payment.currency, func.count(), func.sum(CommissionLedger.amount_minor_units))
        .select_from(CommissionLedger).join(Payment, Payment.id == CommissionLedger.payment_id)
        .where(CommissionLedger.status == "pending", Payment.status == "verified")
        .group_by(Payment.currency)
    ).all()
    return {currency: (int(count), int(total)) for currency, count, total in rows}


def approve_all_pending_commissions(
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Approve every pending commission, including any beyond what the queue lists.

    For the operator CLI, which shows the count and total and asks first. The API
    never calls this: it approves only the commissions a client names.
    """
    return _approve_each([(commission_id, None) for commission_id in pending_commission_ids(db)], admin_user_id, db)


def grant_patient_points(
    patient_id: uuid.UUID,
    points: int,
    reason: str,
    admin_user_id: uuid.UUID,
    db: Session,
    *,
    request_id: uuid.UUID,
) -> dict:
    """Append an audited positive points adjustment and return its new balance.

    Only a super administrator may grant, as with agent grants. Repeating a
    request id returns the original receipt instead of crediting again.
    """
    check_admin(admin_user_id, db, super_admin=True)
    reason = reason.strip()
    if not reason or len(reason) < 3:
        raise ValueError("A reason of at least three characters is required")
    if points <= 0 or points > MAX_MANUAL_POINTS:
        raise ValueError(f"Points must be between 1 and {MAX_MANUAL_POINTS}")

    patient = db.scalar(
        select(Patient)
        .join(User, User.id == Patient.user_id)
        .where(Patient.id == patient_id, User.role.in_(WALLET_ROLES), User.is_active.is_(True))
        .with_for_update(of=Patient)
    )
    if not patient:
        raise ValueError("Active patient not found")

    # The patient row is locked, so concurrent repeats of a request take turns here.
    description = f"Admin grant: {reason}"
    previous = db.scalar(select(PointsLedger).where(
        PointsLedger.patient_id == patient.id, PointsLedger.request_id == request_id,
    ))
    if previous is not None:
        if (previous.event_type, previous.points, previous.description, previous.created_by_user_id) != (
            "manual_adjustment", points, description, admin_user_id,
        ):
            raise PointsGrantConflict("Request ID already used for a different grant")
        return _points_grant_receipt(previous, reason)

    current_balance = int(
        db.scalar(
            select(func.coalesce(func.sum(PointsLedger.points), 0)).where(
                PointsLedger.patient_id == patient.id,
                PointsLedger.policy_version == INR_POLICY_VERSION,
            )
        )
        or 0
    )
    new_balance = current_balance + points
    entry = PointsLedger(
        patient_id=patient.id,
        points=points,
        balance_after=new_balance,
        event_type="manual_adjustment",
        description=description,
        policy_version=INR_POLICY_VERSION,
        created_by_user_id=admin_user_id,
        request_id=request_id,
    )
    db.add(entry)
    db.flush()
    record_domain_event(db, "patient.points_granted", "points_ledger", entry.id,
                        actor_kind="admin", actor_user_id=admin_user_id)
    db.commit()
    db.refresh(entry)
    return _points_grant_receipt(entry, reason)


def _points_grant_receipt(entry: PointsLedger, reason: str) -> dict:
    return {
        "ledger_id": str(entry.id),
        "patient_id": str(entry.patient_id),
        "points_added": entry.points,
        "total_points": entry.balance_after,
        "credit_minor_units": entry.balance_after * 100 // POINTS_PER_RUPEE_OF_TREATMENT_CREDIT,
        "reason": reason,
        "created_by_user_id": str(entry.created_by_user_id),
        "created_at": entry.created_at.isoformat() if entry.created_at else "",
    }
