import uuid
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal

from sqlalchemy import case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.agent import Agent
from app.models.agent_reward import AgentTreatmentReview
from app.models.branch import Branch
from app.models.commission import CommissionLedger, CommissionTier
from app.models.patient import Patient
from app.models.payment import MAX_PAYMENT_MINOR_UNITS, Payment
from app.models.points import PointsLedger
from app.models.referral import Referral
from app.models.treatment_payment_correction import TreatmentPaymentCorrection
from app.models.user import WALLET_ROLES, User
from app.services.agent_points import lock_agent_point_account, record_completed_cycles
from app.services.agent_reward_service import check_admin, reverse_treatment_rewards
from app.services.domain_audit import record_domain_event
from app.services.referral_lock import lock_referral_phone

MINOR_UNITS_PER_RUPEE = Decimal("100")
POINTS_PER_RUPEE = 1
POINTS_PER_RUPEE_OF_TREATMENT_CREDIT = 25
INR_POLICY_VERSION = "inr_v1"
LEGACY_ZAR_POLICY_VERSION = "legacy_zar_v1"
MANUAL_TREATMENT_PREFIX = "manual-referral:"


class ReferralTreatmentConflict(ValueError):
    pass


def _points_balance(
    patient_id: uuid.UUID,
    db: Session,
    policy_version: str,
) -> int:
    return int(
        db.scalar(
            select(func.coalesce(func.sum(PointsLedger.points), 0)).where(
                PointsLedger.patient_id == patient_id,
                PointsLedger.policy_version == policy_version,
            )
        )
        or 0
    )


def _commission_tier(
    agent_id: uuid.UUID,
    db: Session,
) -> tuple[str, Decimal, int]:
    """Use the agent's configured rate, or select a tier from eligible direct recruits."""
    eligible_direct_agents = int(
        db.scalar(
            select(func.count(Agent.id)).where(
                Agent.sponsor_agent_id == agent_id,
                Agent.status == "active",
            )
        )
        or 0
    )

    custom_rate = db.scalar(select(Agent.treatment_commission_percent).where(Agent.id == agent_id))
    if custom_rate is not None:
        return "Agent treatment rate", Decimal(custom_rate), eligible_direct_agents

    tier = db.scalars(
        select(CommissionTier)
        .where(
            CommissionTier.is_active.is_(True),
            CommissionTier.min_eligible_direct_agents <= eligible_direct_agents,
        )
        .order_by(CommissionTier.min_eligible_direct_agents.desc())
    ).first()
    if tier:
        return tier.name, Decimal(tier.commission_percent), eligible_direct_agents

    # Default to the 10% base rate when no custom rate or active tier applies.
    return "Base (10%)", Decimal("10.0000"), eligible_direct_agents


def _payment_amount_paise(amount_rupees: Decimal) -> int:
    if not amount_rupees.is_finite() or amount_rupees <= 0:
        raise ValueError("Amount must be greater than zero")
    if amount_rupees > Decimal(MAX_PAYMENT_MINOR_UNITS) / MINOR_UNITS_PER_RUPEE:
        raise ValueError("Amount is too large to store as a single payment")
    amount_rupees = amount_rupees.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    amount_paise = int(amount_rupees * MINOR_UNITS_PER_RUPEE)
    if amount_paise <= 0:
        raise ValueError("Amount must be at least one paise")
    return amount_paise


def _convert_referral(referral: Referral, now: datetime) -> bool:
    if referral.status == "converted":
        return False
    referral.status = "converted"
    referral.converted_at = now
    return True


def calculate_commission_minor_units(amount_minor_units: int, rate_percent: Decimal) -> int:
    return int((Decimal(amount_minor_units) * rate_percent / 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def is_self_referral(referral: Referral, db: Session) -> bool:
    """True when a partner referred their own mobile number."""
    partner_phone = db.scalar(
        select(User.phone_e164).join(Agent, Agent.user_id == User.id).where(Agent.id == referral.referring_agent_id)
    )
    return partner_phone is not None and partner_phone == referral.patient_phone_e164


def _referral_commission(payment: Payment, referral: Referral, db: Session) -> CommissionLedger | None:
    # A partner earns no commission on a treatment for their own number.
    if is_self_referral(referral, db):
        return None
    tier_name, tier_percent, eligible_agents = _commission_tier(referral.referring_agent_id, db)
    amount = calculate_commission_minor_units(payment.amount_minor_units, tier_percent)
    if not amount:
        return None
    return CommissionLedger(
        agent_id=referral.referring_agent_id, referral_id=referral.id, payment_id=payment.id,
        tier_name=tier_name, tier_percent=tier_percent, eligible_direct_agents=eligible_agents,
        amount_minor_units=amount, status="pending",
    )


def reconcile_referral_commissions(db: Session, *, apply: bool = False) -> dict:
    """Queue missing commissions from verified INR payments with recorded referral attribution."""
    eligible = (
        Payment.status == "verified", Payment.currency == "INR", Payment.referral_id.is_not(None),
        Payment.amount_minor_units > 0,
    )
    has_review = select(AgentTreatmentReview.id).where(AgentTreatmentReview.id == Payment.id).exists()
    has_commission = select(CommissionLedger.id).where(CommissionLedger.payment_id == Payment.id).exists()
    result = {
        "requests": 0, "treatment_minor_units": 0, "commission_minor_units": 0,
        "existing_review_payments": db.scalar(select(func.count()).select_from(Payment).where(*eligible, has_review)) or 0,
    }
    candidates = db.execute(select(Payment, Referral).join(Referral, Referral.id == Payment.referral_id)
                            .where(*eligible, ~has_review, ~has_commission).order_by(Payment.id)).all()
    for payment, referral in candidates:
        if apply:
            # Refunds and approvals lock the payment first. Recheck under the same lock.
            payment = db.scalar(select(Payment).where(Payment.id == payment.id, *eligible)
                                .with_for_update().execution_options(populate_existing=True))
            if payment is None or db.scalar(select(Payment.id).where(Payment.id == payment.id, or_(has_review, has_commission))):
                continue
        commission = _referral_commission(payment, referral, db)
        if commission is None:
            continue
        result["requests"] += 1
        result["treatment_minor_units"] += payment.amount_minor_units
        result["commission_minor_units"] += commission.amount_minor_units
        if apply:
            db.add(commission)
            record_domain_event(db, "commission.reconciled", "payment", payment.id, actor_kind="operator")
    if apply:
        db.commit()
    return result


def process_treatment_payment(
    patient_id: uuid.UUID,
    treatment_name: str,
    amount_rupees: Decimal,
    payment_reference: str,
    branch_id: uuid.UUID | None,
    db: Session,
    *,
    source: Literal["payment_integration", "operator"] = "operator",
) -> dict:
    """Record a trusted collected INR payment without granting patient coins."""
    treatment_name = treatment_name.strip()
    if not 1 <= len(treatment_name) <= 150:
        raise ValueError("Treatment name must contain between 1 and 150 characters")
    if not payment_reference.strip() or len(payment_reference) > 100:
        raise ValueError("Payment reference must contain between 1 and 100 characters")
    if payment_reference.strip().lower().startswith(MANUAL_TREATMENT_PREFIX):
        raise ValueError("This payment reference prefix is reserved for admin treatments")
    amount_paise = _payment_amount_paise(amount_rupees)

    try:
        patient_phone = db.scalar(select(User.phone_e164).join(Patient, Patient.user_id == User.id)
                                  .where(Patient.id == patient_id, User.role.in_(WALLET_ROLES)))
        if patient_phone:
            lock_referral_phone(db, patient_phone)
        patient = db.scalar(select(Patient).join(User, User.id == Patient.user_id)
                            .where(Patient.id == patient_id, User.role.in_(WALLET_ROLES)).with_for_update(of=Patient))
        if not patient:
            raise ValueError("Patient not found")

        if db.scalar(
            select(Payment.id).where(Payment.payment_reference == payment_reference)
        ):
            raise ValueError("Payment reference has already been recorded")

        if branch_id is not None and db.get(Branch, branch_id) is None:
            raise ValueError("Branch not found")

        now = datetime.now(timezone.utc)
        payment = Payment(
            patient_id=patient.id,
            branch_id=branch_id or patient.preferred_branch_id,
            treatment_name=treatment_name,
            amount_minor_units=amount_paise,
            currency="INR",
            status="verified",
            payment_reference=payment_reference,
            verified_at=now,
        )
        db.add(payment)
        db.flush()

        new_points_balance = _points_balance(patient.id, db, INR_POLICY_VERSION)

        referral_converted = False
        referral = db.scalars(
            select(Referral)
            .where(Referral.patient_user_id == patient.user_id)
            .with_for_update()
        ).first()

        # If not linked by user_id yet, link by patient phone number
        if not referral:
            patient_user = db.get(User, patient.user_id)
            if patient_user and patient_user.phone_e164:
                referral = db.scalars(
                    select(Referral)
                    .where(
                        Referral.patient_phone_e164 == patient_user.phone_e164,
                        Referral.patient_user_id.is_(None),
                    )
                    .order_by(Referral.created_at, Referral.id)
                    .with_for_update()
                ).first()
                if referral:
                    referral.patient_user_id = patient.user_id

        commission = None
        if referral:
            payment.referral_id = referral.id
            if branch_id is None and referral.preferred_branch_id is not None:
                payment.branch_id = referral.preferred_branch_id
            referral_converted = _convert_referral(referral, now)
            commission = _referral_commission(payment, referral, db)
            if commission is not None:
                db.add(commission)

        record_domain_event(db, "payment.verified", "payment", payment.id, actor_kind=source)
        db.commit()
        db.refresh(payment)
    except IntegrityError as exc:
        db.rollback()
        if "payment_reference" in str(exc).lower():
            raise ValueError("Payment reference has already been recorded") from exc
        raise
    except Exception:
        db.rollback()
        raise

    return {
        "payment_id": str(payment.id),
        "treatment_name": payment.treatment_name,
        "amount_minor_units": payment.amount_minor_units,
        "currency": payment.currency,
        "status": payment.status,
        "points_earned": 0,
        "new_points_balance": new_points_balance,
        "agent_commission_minor_units": commission.amount_minor_units if commission else None,
        "referral_converted": referral_converted,
    }


def _can_correct_treatment(payment: Payment, commission: CommissionLedger | None) -> bool:
    return (
        payment.status == "verified" and payment.currency == "INR" and payment.recorded_by_user_id is not None
        and payment.patient_coins == 0 and commission is not None and commission.status in {"pending", "approved"}
        and commission.referral_id == payment.referral_id
        and commission.reversal_of_id is None and commission.paid_at is None
    )


def _manual_treatment_receipt(
    payment: Payment, new_points_balance: int | None = None, *, commission: CommissionLedger | None = None,
) -> dict:
    if payment.status == "refunded":
        credit_status = "refunded"
    elif not payment.patient_coins:
        credit_status = "none"
    elif payment.patient_id is None:
        credit_status = "pending_signup"
    else:
        credit_status = "credited"
    return {
        "payment_id": str(payment.id),
        "amount_minor_units": payment.amount_minor_units,
        "patient_coins": payment.patient_coins,
        "credit_status": credit_status,
        "new_points_balance": new_points_balance,
        "status": payment.status,
        "can_edit": _can_correct_treatment(payment, commission),
        "commission_amount_minor_units": commission.amount_minor_units if commission else None,
        "commission_rate_percent": float(commission.tier_percent) if commission else None,
        "commission_status": commission.status if commission else None,
    }


def get_referral_treatments(referral_ids: list[uuid.UUID], db: Session) -> dict[uuid.UUID, dict]:
    if not referral_ids:
        return {}
    payments = db.scalars(
        select(Payment)
        .where(Payment.referral_id.in_(referral_ids), Payment.recorded_by_user_id.is_not(None))
        .order_by(
            case((Payment.status == "verified", 0), else_=1),
            Payment.created_at.desc(), Payment.id.desc(),
        )
    )
    by_referral = {}
    for payment in payments:
        by_referral.setdefault(payment.referral_id, payment)
    commissions_by_payment: dict[uuid.UUID, list[CommissionLedger]] = {}
    for commission in db.scalars(select(CommissionLedger).where(
        CommissionLedger.payment_id.in_([payment.id for payment in by_referral.values()]),
    )):
        commissions_by_payment.setdefault(commission.payment_id, []).append(commission)
    receipts = {}
    for referral_id, payment in by_referral.items():
        commissions = commissions_by_payment.get(payment.id, [])
        receipts[referral_id] = _manual_treatment_receipt(payment, commission=commissions[0] if len(commissions) == 1 else None)
    return receipts


def correct_referral_treatment(
    referral_id: uuid.UUID, payment_id: uuid.UUID, *, amount_rupees: Decimal,
    expected_amount_minor_units: int, reason: str, admin_user_id: uuid.UUID, db: Session,
) -> dict:
    check_admin(admin_user_id, db)
    amount = _payment_amount_paise(amount_rupees)
    reason = reason.strip()
    if not 3 <= len(reason) <= 220:
        raise ValueError("Enter a correction reason of 3 to 220 characters.")
    payment = db.get(Payment, payment_id, with_for_update=True, populate_existing=True)
    if payment is None or payment.referral_id != referral_id or payment.recorded_by_user_id is None:
        raise LookupError("Recorded referral payment not found.")

    # Match approval/refund lock order so they cannot race an amount correction.
    commissions = db.scalars(select(CommissionLedger).where(CommissionLedger.payment_id == payment_id)
                             .with_for_update().execution_options(populate_existing=True)).all()
    commission = commissions[0] if len(commissions) == 1 else None
    if (not _can_correct_treatment(payment, commission)
            or db.get(AgentTreatmentReview, payment_id) is not None
            or db.scalar(select(PointsLedger.id).where(PointsLedger.payment_id == payment_id).limit(1)) is not None):
        raise ReferralTreatmentConflict("Only a verified manual payment with an unpaid commission and no patient credits can be corrected.")
    if commission is None:
        raise ReferralTreatmentConflict("No unpaid commission found.")
    if payment.amount_minor_units != expected_amount_minor_units:
        raise ReferralTreatmentConflict("The treatment amount changed. Refresh the referral and review it again.")
    if payment.amount_minor_units == amount:
        return _manual_treatment_receipt(payment, commission=commission)

    commission_amount = calculate_commission_minor_units(amount, Decimal(commission.tier_percent))
    if commission_amount == 0:
        raise ValueError("Enter a treatment amount large enough to earn at least one paise of commission.")
    if commission.status == "approved":
        lock_agent_point_account(commission.agent_id, db)
        record_completed_cycles(commission.agent_id, db)
    db.add(TreatmentPaymentCorrection(
        payment_id=payment.id, admin_user_id=admin_user_id, reason=reason,
        previous_amount_minor_units=payment.amount_minor_units, amount_minor_units=amount,
        previous_commission_minor_units=commission.amount_minor_units, commission_minor_units=commission_amount,
        previous_commission_status=commission.status, previous_approved_at=commission.approved_at,
        previous_approved_by_user_id=commission.approved_by_user_id,
    ))
    payment.amount_minor_units = amount
    commission.amount_minor_units = commission_amount
    commission.status = "pending"
    commission.approved_at = None
    commission.approved_by_user_id = None
    record_domain_event(db, "payment.corrected", "payment", payment.id,
                        actor_kind="admin", actor_user_id=admin_user_id)
    db.commit()
    return _manual_treatment_receipt(payment, commission=commission)


def attach_referral_treatments(referral: Referral, patient: Patient, db: Session) -> None:
    """Link previously recorded treatments during OTP-backed patient signup."""
    payments = db.scalars(
        select(Payment)
        .where(Payment.referral_id == referral.id, Payment.patient_id.is_(None))
        .order_by(Payment.created_at, Payment.id)
        .with_for_update()
    ).all()
    for payment in payments:
        if payment.status == "verified":
            payment.patient_coins = 0
        payment.patient_id = patient.id


def ensure_patient_wallet(
    user: User,
    db: Session,
    *,
    actor_kind: Literal["admin", "agent"],
    actor_user_id: uuid.UUID,
    link_referral: bool = True,
) -> Patient:
    """Return the account's patient wallet, opening one for a referral partner who is also a patient."""
    if user.role not in WALLET_ROLES or not user.is_active:
        raise ValueError("This account cannot hold a patient wallet")
    lock_referral_phone(db, user.phone_e164)
    patient = db.scalar(select(Patient).where(Patient.user_id == user.id).with_for_update())
    if patient is not None:
        return patient

    # Like patient signup: the earliest lead for this number keeps its attribution, unless it is linked to someone else.
    referral = None
    if link_referral:
        referral = db.scalars(
            select(Referral)
            .where(Referral.patient_phone_e164 == user.phone_e164)
            .order_by(Referral.created_at.asc(), Referral.id.asc())
            .with_for_update()
        ).first()
        if referral is not None and referral.patient_user_id not in (None, user.id):
            referral = None
    patient = Patient(user_id=user.id, preferred_branch_id=referral.preferred_branch_id if referral else None)
    db.add(patient)
    db.flush()
    if referral is not None:
        referral.patient_user_id = user.id
        attach_referral_treatments(referral, patient, db)
    record_domain_event(db, "patient_wallet.opened", "patient", patient.id,
                        actor_kind=actor_kind, actor_user_id=actor_user_id)
    return patient


def record_referral_treatment(
    referral_id: uuid.UUID,
    amount_rupees: Decimal,
    patient_coins: int,
    request_id: uuid.UUID,
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Record a collected amount and queue compensation for the referring agent."""
    amount_paise = _payment_amount_paise(amount_rupees)
    if type(patient_coins) is not int or patient_coins != 0:
        raise ValueError("Referral treatments award points and commission to the agent.")

    check_admin(admin_user_id, db)

    phone = db.scalar(select(Referral.patient_phone_e164).where(Referral.id == referral_id))
    if phone is None:
        raise LookupError("Referral not found")
    lock_referral_phone(db, phone)
    referral = db.get(Referral, referral_id, with_for_update=True, populate_existing=True)
    if referral is None:
        raise LookupError("Referral not found")

    reference = f"{MANUAL_TREATMENT_PREFIX}{request_id}"
    existing = db.scalar(select(Payment).where(Payment.payment_reference == reference))
    if existing is not None:
        if (existing.referral_id != referral_id or existing.recorded_by_user_id is None
                or existing.amount_minor_units != amount_paise):
            raise ReferralTreatmentConflict("This treatment request was already used with different details. Refresh the referral.")
        balance = _points_balance(existing.patient_id, db, INR_POLICY_VERSION) if existing.patient_id is not None else None
        commissions = db.scalars(select(CommissionLedger).where(CommissionLedger.payment_id == existing.id).limit(2)).all()
        return _manual_treatment_receipt(existing, balance, commission=commissions[0] if len(commissions) == 1 else None)

    if db.scalar(select(Payment.id).where(
        Payment.referral_id == referral.id, Payment.recorded_by_user_id.is_not(None), Payment.status == "verified",
    )):
        raise ReferralTreatmentConflict("An active treatment has already been recorded for this referral.")

    patient_user = db.scalar(select(User).where(User.phone_e164 == phone))
    patient = None
    if patient_user is not None:
        if patient_user.role not in WALLET_ROLES:
            raise ValueError("This mobile number belongs to a Kezza staff account, so it can't hold a patient wallet")
        if not patient_user.is_active:
            raise ValueError("This mobile number belongs to a deactivated account")
        if referral.patient_user_id not in (None, patient_user.id):
            raise ReferralTreatmentConflict("This mobile number does not match the linked patient")
        patient = db.scalar(select(Patient).where(Patient.user_id == patient_user.id).with_for_update())
        if patient is None and patient_user.role == "agent":
            # A referral partner can also be a patient: open their wallet. This referral is linked below.
            patient = ensure_patient_wallet(patient_user, db, actor_kind="admin", actor_user_id=admin_user_id,
                                            link_referral=False)
        if patient is None:
            raise ValueError("This mobile number does not have a patient wallet")
        if referral.patient_user_id is None:
            linked_id = db.scalar(select(Referral.id).where(Referral.patient_user_id == patient_user.id))
            if linked_id is not None:
                raise ReferralTreatmentConflict("The patient wallet belongs to a different referral")
            referral.patient_user_id = patient_user.id
            attach_referral_treatments(referral, patient, db)
    elif referral.patient_user_id is not None:
        raise ReferralTreatmentConflict("This mobile number does not match the linked patient")

    now = datetime.now(timezone.utc)
    payment = Payment(
        patient_id=patient.id if patient else None,
        referral_id=referral.id,
        recorded_by_user_id=admin_user_id,
        patient_coins=0,
        branch_id=referral.preferred_branch_id or (patient.preferred_branch_id if patient else None),
        treatment_name=referral.service_interest or "Referred treatment",
        amount_minor_units=amount_paise,
        currency="INR",
        status="verified",
        payment_reference=reference,
        verified_at=now,
    )
    db.add(payment)
    _convert_referral(referral, now)
    try:
        db.flush()
        balance = _points_balance(patient.id, db, INR_POLICY_VERSION) if patient is not None else None
        commission = _referral_commission(payment, referral, db)
        if commission is not None:
            db.add(commission)
        receipt = _manual_treatment_receipt(payment, balance, commission=commission)
        record_domain_event(db, "payment.recorded", "payment", payment.id,
                            actor_kind="admin", actor_user_id=admin_user_id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", "") or ""
        if constraint in {"payments_payment_reference_key", "uq_verified_manual_payment_per_referral"}:
            raise ReferralTreatmentConflict("A treatment has already been recorded. Refresh the referral.") from exc
        raise
    return receipt


def reverse_treatment_payment(
    payment_id: uuid.UUID,
    reason: str,
    db: Session,
) -> dict:
    """Record a full refund and append linked point and commission reversals."""
    reason = reason.strip()
    if not 3 <= len(reason) <= 255:
        raise ValueError("Refund reason must contain between 3 and 255 characters")

    try:
        payment = db.scalar(
            select(Payment).where(Payment.id == payment_id)
            .with_for_update().execution_options(populate_existing=True)
        )
        if not payment:
            raise ValueError("Payment not found")
        if payment.status == "refunded":
            return {
                "payment_id": str(payment.id),
                "status": "refunded",
                "already_reversed": True,
            }
        if payment.status != "verified":
            raise ValueError("Only verified payments can be refunded")

        if payment.patient_id is not None:
            db.scalar(select(Patient.id).where(Patient.id == payment.patient_id).with_for_update())

        reward_entries = db.scalars(
            select(PointsLedger).where(
                PointsLedger.payment_id == payment.id,
                PointsLedger.event_type == "treatment_reward",
                PointsLedger.points > 0,
            ).order_by(PointsLedger.created_at, PointsLedger.id)
        ).all()
        reversed_points = 0
        balances: dict[str, int] = {}
        for reward in reward_entries:
            policy = reward.policy_version
            if policy not in balances:
                balances[policy] = _points_balance(reward.patient_id, db, policy)
            balances[policy] -= reward.points
            db.add(
                PointsLedger(
                    patient_id=reward.patient_id,
                    payment_id=payment.id,
                    reversal_of_id=reward.id,
                    points=-reward.points,
                    balance_after=balances[policy],
                    event_type="refund_reversal",
                    description=f"Reward reversal: {reason}"[:255],
                    policy_version=policy,
                )
            )
            reversed_points += reward.points

        original_commissions = db.scalars(
            select(CommissionLedger).where(
                CommissionLedger.payment_id == payment.id,
                CommissionLedger.status.in_(("pending", "approved", "paid")),
            )
        ).all()
        legacy_agent_id = db.scalar(select(AgentTreatmentReview.agent_id).where(AgentTreatmentReview.id == payment.id))
        agent_ids = {original.agent_id for original in original_commissions}
        if legacy_agent_id is not None:
            agent_ids.add(legacy_agent_id)
        for agent_id in sorted(agent_ids):
            lock_agent_point_account(agent_id, db)
            record_completed_cycles(agent_id, db)
        reversed_commission_minor_units = 0
        for original in original_commissions:
            db.add(
                CommissionLedger(
                    agent_id=original.agent_id,
                    referral_id=original.referral_id,
                    payment_id=payment.id,
                    reversal_of_id=original.id,
                    tier_percent=original.tier_percent,
                    tier_name=original.tier_name,
                    eligible_direct_agents=original.eligible_direct_agents,
                    amount_minor_units=-original.amount_minor_units,
                    status="reversed",
                )
            )
            reversed_commission_minor_units += original.amount_minor_units

        payment.status = "refunded"
        payment.refunded_at = datetime.now(timezone.utc)
        payment.refund_reason = reason
        reverse_treatment_rewards(payment.id, payment.refunded_at, db)
        record_domain_event(db, "payment.refunded", "payment", payment.id, actor_kind="payment_integration")
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {
        "payment_id": str(payment.id),
        "status": "refunded",
        "already_reversed": False,
        "reversed_points": reversed_points,
        "reversed_commission_minor_units": reversed_commission_minor_units,
        "currency": payment.currency,
    }
