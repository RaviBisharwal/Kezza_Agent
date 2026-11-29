import uuid
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.agent import Agent
from app.models.branch import Branch
from app.models.commission import CommissionLedger, CommissionTier
from app.models.patient import Patient
from app.models.payment import MAX_PAYMENT_MINOR_UNITS, Payment
from app.models.points import PointsLedger
from app.models.referral import Referral
from app.models.user import User
from app.services.agent_reward_service import add_treatment_review, reverse_treatment_rewards

MINOR_UNITS_PER_RUPEE = Decimal("100")
POINTS_PER_RUPEE = 1
POINTS_PER_RUPEE_OF_TREATMENT_CREDIT = 25
INR_POLICY_VERSION = "inr_v1"
LEGACY_ZAR_POLICY_VERSION = "legacy_zar_v1"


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
    """Select a tier from the agent's active, eligible direct recruits."""
    eligible_direct_agents = int(
        db.scalar(
            select(func.count(Agent.id)).where(
                Agent.sponsor_agent_id == agent_id,
                Agent.status == "active",
            )
        )
        or 0
    )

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

    # Missing or disabled tier configuration must never inflate commission.
    return "Base (1%)", Decimal("1.0000"), eligible_direct_agents


def process_treatment_payment(
    patient_id: uuid.UUID,
    treatment_name: str,
    amount_rupees: Decimal,
    payment_reference: str,
    branch_id: uuid.UUID | None,
    db: Session,
    recorded_by_user_id: uuid.UUID | None = None,
) -> dict:
    """Record a trusted collected INR payment and append financial ledger rows.

    This function is called only by the payment-verification integration route.
    Payment amounts are stored as integer paise. The patient row lock serializes
    point-balance updates for this patient; the unique payment reference is the
    final duplicate guard for concurrent requests.
    """
    treatment_name = treatment_name.strip()
    if not 1 <= len(treatment_name) <= 150:
        raise ValueError("Treatment name must contain between 1 and 150 characters")
    if not payment_reference.strip() or len(payment_reference) > 100:
        raise ValueError("Payment reference must contain between 1 and 100 characters")
    if not amount_rupees.is_finite() or amount_rupees <= 0:
        raise ValueError("Amount must be greater than zero")
    if amount_rupees > Decimal(MAX_PAYMENT_MINOR_UNITS) / MINOR_UNITS_PER_RUPEE:
        raise ValueError("Amount is too large to store as a single payment")
    amount_rupees = amount_rupees.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    amount_paise = int(amount_rupees * MINOR_UNITS_PER_RUPEE)
    if amount_paise <= 0:
        raise ValueError("Amount must be at least one paise")

    try:
        patient = db.scalar(
            select(Patient).where(Patient.id == patient_id).with_for_update()
        )
        if not patient:
            raise ValueError("Patient not found")

        if branch_id is not None:
            branch = db.get(Branch, branch_id)
            if not branch or not branch.is_active:
                raise ValueError("Invalid or inactive branch")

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

        # One whole point per whole rupee collected; fractional rupees do not
        # earn a partial point because the points ledger uses integer points.
        points_earned = amount_paise // int(MINOR_UNITS_PER_RUPEE)
        previous_balance = _points_balance(patient.id, db, INR_POLICY_VERSION)
        new_points_balance = previous_balance + points_earned
        reward = PointsLedger(
            patient_id=patient.id,
            payment_id=payment.id,
            points=points_earned,
            balance_after=new_points_balance,
            event_type="treatment_reward",
            description=(
                f"Reward points for {treatment_name}"
                if recorded_by_user_id is None
                else f"Reward points for {treatment_name} (recorded by clinic admin)"
            ),
            created_by_user_id=recorded_by_user_id,
            policy_version=INR_POLICY_VERSION,
        )
        db.add(reward)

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

        if referral:
            if referral.status != "converted":
                referral.status = "converted"
                referral.converted_at = now
                referral_converted = True

            add_treatment_review(referral, payment, now, db)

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
        "points_earned": points_earned,
        "new_points_balance": new_points_balance,
        "agent_commission_minor_units": None,
        "referral_converted": referral_converted,
    }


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

        patient = db.scalar(
            select(Patient).where(Patient.id == payment.patient_id).with_for_update()
        )
        if not patient:
            raise ValueError("Patient not found")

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
                balances[policy] = _points_balance(patient.id, db, policy)
            balances[policy] -= reward.points
            db.add(
                PointsLedger(
                    patient_id=patient.id,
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
