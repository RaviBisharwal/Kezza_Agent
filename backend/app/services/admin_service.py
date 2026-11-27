import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from app.models.agent import Agent
from app.models.commission import CommissionLedger
from app.models.patient import Patient
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.branch import Branch
from app.models.referral import Referral
from app.models.user import User
from app.services.payment_service import INR_POLICY_VERSION, POINTS_PER_RUPEE_OF_TREATMENT_CREDIT

MAX_MANUAL_POINTS = 1_000_000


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
    issued_points = int(db.scalar(select(func.coalesce(func.sum(PointsLedger.points), 0)).where(PointsLedger.policy_version == INR_POLICY_VERSION, PointsLedger.points > 0, *within(PointsLedger))) or 0)
    redeemed_points = int(db.scalar(select(func.coalesce(func.sum(-PointsLedger.points), 0)).where(PointsLedger.policy_version == INR_POLICY_VERSION, PointsLedger.event_type == "redemption", PointsLedger.points < 0, *within(PointsLedger))) or 0)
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
        select(Referral, Agent.agent_code, User.full_name, Branch.name)
        .join(Agent, Agent.id == Referral.referring_agent_id)
        .join(User, User.id == Agent.user_id)
        .outerjoin(Branch, Branch.id == Referral.preferred_branch_id)
        .order_by(Referral.created_at.desc())
        .limit(200)
    ).all()
    return [{
        "referral_id": str(ref.id), "patient_name": ref.patient_name,
        "patient_phone_e164": ref.patient_phone_e164, "status": ref.status,
        "service_interest": ref.service_interest, "agent_code": code,
        "agent_name": agent_name, "branch_name": branch_name,
        "referral_date": ref.referral_date.isoformat(),
        "created_at": ref.created_at.isoformat() if ref.created_at else "",
    } for ref, code, agent_name, branch_name in rows]


def list_admin_agents(db: Session) -> list[dict]:
    rows = db.execute(
        select(Agent.id, Agent.agent_code, Agent.status, User.full_name)
        .join(User, User.id == Agent.user_id)
        .order_by(User.full_name.asc(), Agent.agent_code.asc())
        .limit(500)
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
            Payment.patient_id.in_(
                select(Patient.id)
                .join(Referral, Referral.patient_user_id == Patient.user_id)
                .where(Referral.referring_agent_id == agent_id)
            )
        )
    rows = db.execute(
        select(
            Branch.id, Branch.code, Branch.name, Branch.city, Branch.is_active,
            func.count(Payment.id).label("payments"),
            func.coalesce(func.sum(Payment.amount_minor_units), 0).label("revenue"),
        )
        .outerjoin(Payment, and_(Payment.branch_id == Branch.id, *payment_filters))
        .group_by(Branch.id, Branch.code, Branch.name, Branch.city, Branch.is_active)
        .order_by(Branch.name.asc())
    ).all()

    result = []
    for row in rows:
        referral_filters = [Referral.preferred_branch_id == row.id, *_period_filters(Referral.created_at, start, end)]
        if agent_id:
            referral_filters.append(Referral.referring_agent_id == agent_id)
        if treatment:
            referral_filters.append(Referral.service_interest.icontains(treatment, autoescape=True))
        referrals = int(db.scalar(select(func.count()).select_from(Referral).where(*referral_filters)) or 0)
        converted_filters = [*referral_filters, Referral.status == "converted"]
        conversions = int(db.scalar(select(func.count()).select_from(Referral).where(*converted_filters)) or 0)
        patient_filters = [Patient.preferred_branch_id == row.id, *_period_filters(Patient.created_at, start, end)]
        if agent_id:
            patient_filters.append(Patient.user_id.in_(select(Referral.patient_user_id).where(Referral.referring_agent_id == agent_id)))
        registered_patients = int(db.scalar(select(func.count()).select_from(Patient).where(*patient_filters)) or 0)
        commissions = db.execute(
            select(CommissionLedger.status, func.count(CommissionLedger.id), func.coalesce(func.sum(CommissionLedger.amount_minor_units), 0))
            .join(Payment, Payment.id == CommissionLedger.payment_id)
            .where(Payment.branch_id == row.id, *payment_filters)
            .group_by(CommissionLedger.status)
        ).all()
        commission_totals = {status: (int(count), int(amount)) for status, count, amount in commissions}
        points_query = select(func.coalesce(func.sum(PointsLedger.points), 0)).join(Payment, Payment.id == PointsLedger.payment_id).where(
            Payment.branch_id == row.id,
            PointsLedger.policy_version == INR_POLICY_VERSION,
            PointsLedger.points > 0,
            *payment_filters,
        )
        points_issued = int(db.scalar(points_query) or 0)
        pending_count, pending_amount = commission_totals.get("pending", (0, 0))
        result.append({
            "branch_id": str(row.id), "code": row.code, "name": row.name,
            "city": row.city, "is_active": row.is_active, "verified_payments": row.payments,
            "registered_patients": registered_patients, "referrals_received": referrals,
            "successful_conversions": conversions,
            "conversion_percent": round((conversions / referrals) * 100, 1) if referrals else 0,
            "verified_revenue_minor_units": int(row.revenue),
            "commission_generated_minor_units": sum(amount for _, amount in commission_totals.values()),
            "commission_paid_minor_units": commission_totals.get("paid", (0, 0))[1],
            "pending_approvals": pending_count,
            "pending_commission_minor_units": pending_amount,
            "patient_loyalty_points_issued": points_issued,
            "currency": "INR",
        })
    return result


def search_patients(query: str, db: Session) -> list[dict]:
    """Find a bounded set of patients by name or phone for audited point grants."""
    term = query.strip()
    if len(term) < 2:
        raise ValueError("Search using at least two letters or digits")

    balance = func.coalesce(func.sum(PointsLedger.points), 0)
    rows = db.execute(
        select(
            Patient.id,
            User.full_name,
            User.phone_e164,
            balance.label("total_points"),
        )
        .join(User, User.id == Patient.user_id)
        .outerjoin(
            PointsLedger,
            and_(
                PointsLedger.patient_id == Patient.id,
                PointsLedger.policy_version == INR_POLICY_VERSION,
            ),
        )
        .where(
            User.role == "patient",
            User.is_active.is_(True),
            User.full_name.icontains(term, autoescape=True)
            | User.phone_e164.icontains(term, autoescape=True),
        )
        .group_by(Patient.id, User.full_name, User.phone_e164)
        .order_by(User.full_name.asc(), Patient.id.asc())
        .limit(50)
    ).all()

    return [
        {
            "patient_id": str(patient_id),
            "full_name": full_name,
            "phone_e164": phone_e164,
            "total_points": int(total_points),
            "credit_minor_units": int(total_points) * 100 // POINTS_PER_RUPEE_OF_TREATMENT_CREDIT,
        }
        for patient_id, full_name, phone_e164, total_points in rows
    ]


def list_pending_commissions(db: Session) -> list[dict]:
    """List at most 100 pending commissions with the context admins need."""
    agent_user = aliased(User)
    patient_user = aliased(User)
    rows = db.execute(
        select(
            CommissionLedger,
            Agent.agent_code,
            agent_user.full_name,
            agent_user.phone_e164,
            patient_user.full_name,
            patient_user.phone_e164,
            Payment.treatment_name,
            Payment.currency,
        )
        .join(Agent, Agent.id == CommissionLedger.agent_id)
        .join(agent_user, agent_user.id == Agent.user_id)
        .join(Payment, Payment.id == CommissionLedger.payment_id)
        .join(Patient, Patient.id == Payment.patient_id)
        .join(patient_user, patient_user.id == Patient.user_id)
        .where(CommissionLedger.status == "pending", Payment.status == "verified")
        .order_by(CommissionLedger.created_at.asc(), CommissionLedger.id.asc())
        .limit(100)
    ).all()

    return [
        {
            "commission_id": str(commission.id),
            "agent_name": agent_name,
            "agent_phone_e164": agent_phone,
            "agent_code": agent_code,
            "patient_name": patient_name,
            "patient_phone_e164": patient_phone,
            "treatment_name": treatment_name,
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
        ) in rows
    ]


def approve_commission(
    commission_id: uuid.UUID,
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Approve a pending commission after locking its payment and ledger row."""
    try:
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

        commission.status = "approved"
        commission.approved_at = datetime.now(timezone.utc)
        commission.approved_by_user_id = admin_user_id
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


def approve_all_pending_commissions(
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Approve all currently pending commissions."""
    pending_commissions = db.scalars(
        select(CommissionLedger.id)
        .join(Payment, Payment.id == CommissionLedger.payment_id)
        .where(CommissionLedger.status == "pending", Payment.status == "verified")
    ).all()

    approved_ids = []
    failed_count = 0
    for comm_id in pending_commissions:
        try:
            res = approve_commission(comm_id, admin_user_id, db)
            approved_ids.append(res["commission_id"])
        except (ValueError, IntegrityError):
            failed_count += 1
            continue

    return {
        "approved_count": len(approved_ids),
        "failed_count": failed_count,
        "approved_commission_ids": approved_ids,
        "approved_by_user_id": str(admin_user_id),
    }


def grant_patient_points(
    patient_id: uuid.UUID,
    points: int,
    reason: str,
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Append an audited positive points adjustment and return its new balance."""
    reason = reason.strip()
    if not reason or len(reason) < 3:
        raise ValueError("A reason of at least three characters is required")
    if points <= 0 or points > MAX_MANUAL_POINTS:
        raise ValueError(f"Points must be between 1 and {MAX_MANUAL_POINTS}")

    patient = db.scalar(
        select(Patient)
        .join(User, User.id == Patient.user_id)
        .where(Patient.id == patient_id, User.role == "patient", User.is_active.is_(True))
        .with_for_update(of=Patient)
    )
    if not patient:
        raise ValueError("Active patient not found")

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
        description=f"Admin grant: {reason}",
        policy_version=INR_POLICY_VERSION,
        created_by_user_id=admin_user_id,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)

    return {
        "ledger_id": str(entry.id),
        "patient_id": str(patient.id),
        "points_added": points,
        "total_points": new_balance,
        "credit_minor_units": new_balance * 100 // POINTS_PER_RUPEE_OF_TREATMENT_CREDIT,
        "reason": reason,
        "created_by_user_id": str(admin_user_id),
        "created_at": entry.created_at.isoformat() if entry.created_at else "",
    }
