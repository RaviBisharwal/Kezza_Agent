"""Kezza Coins that patients use on clinic bills.

An admin records a redemption at billing: the coins leave the wallet as a 'redemption'
entry in points_ledger, and the bill is discounted by their treatment-credit value
(25 coins = ₹1). A reversal returns the coins with a 'redemption_reversal' entry that
points at the original entry, so the ledger stays append-only.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased

from app.models.patient import Patient
from app.models.patient_redemption import PatientRedemption
from app.models.points import PointsLedger
from app.models.user import WALLET_ROLES, User
from app.services.agent_reward_service import check_admin
from app.services.domain_audit import record_domain_event
from app.services.payment_service import INR_POLICY_VERSION, POINTS_PER_RUPEE_OF_TREATMENT_CREDIT

# The smallest redemption: 5,000 coins are ₹200 of treatment credit.
MIN_REDEMPTION_POINTS = 5_000
# Coins pay at most this share of one bill; the patient pays the rest.
MAX_BILL_SHARE_PERCENT = 50
# Coins are used in steps of 25, so every discount is a whole number of rupees.
REDEMPTION_POINT_STEP = POINTS_PER_RUPEE_OF_TREATMENT_CREDIT
REDEMPTION_HISTORY_LIMIT = 50


class RedemptionConflict(ValueError):
    """The wallet or the redemption changed since the admin reviewed it."""


def redemption_rules() -> dict:
    return {
        "min_points": MIN_REDEMPTION_POINTS,
        "point_step": REDEMPTION_POINT_STEP,
        "max_bill_percent": MAX_BILL_SHARE_PERCENT,
        "points_per_rupee": POINTS_PER_RUPEE_OF_TREATMENT_CREDIT,
    }


def credit_for_points(points: int) -> int:
    """The bill discount in paise: each coin is exactly 4 paise."""
    return points * 100 // POINTS_PER_RUPEE_OF_TREATMENT_CREDIT


def max_points_for_bill(bill_minor_units: int) -> int:
    """The most coins one bill can take: its allowed share, rounded down to whole rupees."""
    whole_rupees = bill_minor_units * MAX_BILL_SHARE_PERCENT // 100 // 100
    return whole_rupees * POINTS_PER_RUPEE_OF_TREATMENT_CREDIT


def redeemable_points(balance: int) -> int:
    """Coins a patient can use now, before the bill limit; 0 below the minimum."""
    usable = max(balance, 0) // REDEMPTION_POINT_STEP * REDEMPTION_POINT_STEP
    return usable if usable >= MIN_REDEMPTION_POINTS else 0


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    # SQLite test databases return timestamps without their UTC offset.
    return (value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)).isoformat()


def _balance(patient_id: uuid.UUID, db: Session) -> int:
    return int(db.scalar(select(func.coalesce(func.sum(PointsLedger.points), 0)).where(
        PointsLedger.patient_id == patient_id, PointsLedger.policy_version == INR_POLICY_VERSION,
    )) or 0)


def _lock_wallet(patient_id: uuid.UUID, db: Session) -> Patient:
    """Lock the patient row, so balance checks and reversals for one wallet take turns."""
    patient = db.scalar(
        select(Patient)
        .join(User, User.id == Patient.user_id)
        .where(Patient.id == patient_id, User.role.in_(WALLET_ROLES), User.is_active.is_(True))
        .with_for_update(of=Patient)
    )
    if patient is None:
        raise LookupError("Active patient wallet not found")
    return patient


def _names(db: Session, *user_ids: uuid.UUID | None) -> dict[uuid.UUID, str]:
    ids = {user_id for user_id in user_ids if user_id is not None}
    if not ids:
        return {}
    return dict(db.execute(select(User.id, User.full_name).where(User.id.in_(ids))).all())


def _row(redemption: PatientRedemption, names: dict[uuid.UUID, str]) -> dict:
    return {
        "redemption_id": str(redemption.id),
        "patient_id": str(redemption.patient_id),
        "points": redemption.points,
        "credit_minor_units": redemption.credit_minor_units,
        "bill_minor_units": redemption.bill_minor_units,
        "payable_minor_units": redemption.bill_minor_units - redemption.credit_minor_units,
        "bill_reference": redemption.bill_reference,
        "status": redemption.status,
        "recorded_by": names.get(redemption.created_by_user_id, "Admin"),
        "created_at": _iso(redemption.created_at),
        "reversed_by": names.get(redemption.reversed_by_user_id, "Admin") if redemption.reversed_by_user_id else None,
        "reversal_reason": redemption.reversal_reason,
        "reversed_at": _iso(redemption.reversed_at),
    }


def _receipt(redemption: PatientRedemption, db: Session) -> dict:
    names = _names(db, redemption.created_by_user_id, redemption.reversed_by_user_id)
    return {
        **_row(redemption, names),
        "total_points": _balance(redemption.patient_id, db),
    }


def redeem_patient_points(
    patient_id: uuid.UUID,
    points: int,
    bill_minor_units: int,
    bill_reference: str | None,
    request_id: uuid.UUID,
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Use a patient's coins on one clinic bill and return the receipt.

    Repeating a request id returns the first receipt instead of spending twice.
    """
    check_admin(admin_user_id, db)
    reference = (bill_reference or "").strip() or None
    patient = _lock_wallet(patient_id, db)

    previous = db.scalar(select(PatientRedemption).where(
        PatientRedemption.patient_id == patient.id, PatientRedemption.request_id == request_id,
    ))
    if previous is not None:
        if (previous.points, previous.bill_minor_units, previous.bill_reference, previous.created_by_user_id) != (
            points, bill_minor_units, reference, admin_user_id,
        ):
            raise RedemptionConflict("This request was already used for a different redemption. Review it again.")
        return _receipt(previous, db)

    if bill_minor_units <= 0:
        raise ValueError("Enter the bill amount")
    if points < MIN_REDEMPTION_POINTS:
        raise ValueError(f"Use at least {MIN_REDEMPTION_POINTS:,} coins")
    if points % REDEMPTION_POINT_STEP:
        raise ValueError(f"Use coins in steps of {REDEMPTION_POINT_STEP}, so the discount is in whole rupees")
    if points > max_points_for_bill(bill_minor_units):
        raise ValueError(f"Coins can pay at most {MAX_BILL_SHARE_PERCENT}% of a bill")

    balance = _balance(patient.id, db)
    if points > balance:
        raise RedemptionConflict(f"The wallet has {max(balance, 0):,} coins now. Review the redemption again.")

    entry = PointsLedger(
        patient_id=patient.id,
        points=-points,
        balance_after=balance - points,
        event_type="redemption",
        description=f"Used on a clinic bill ({reference})" if reference else "Used on a clinic bill",
        policy_version=INR_POLICY_VERSION,
        created_by_user_id=admin_user_id,
    )
    db.add(entry)
    db.flush()
    redemption = PatientRedemption(
        patient_id=patient.id,
        request_id=request_id,
        points=points,
        credit_minor_units=credit_for_points(points),
        bill_minor_units=bill_minor_units,
        bill_reference=reference,
        status="redeemed",
        ledger_entry_id=entry.id,
        created_by_user_id=admin_user_id,
    )
    db.add(redemption)
    db.flush()
    record_domain_event(db, "patient.coins_redeemed", "patient_redemption", redemption.id,
                        actor_kind="admin", actor_user_id=admin_user_id)
    db.commit()
    db.refresh(redemption)
    return _receipt(redemption, db)


def reverse_patient_redemption(
    patient_id: uuid.UUID,
    redemption_id: uuid.UUID,
    reason: str,
    admin_user_id: uuid.UUID,
    db: Session,
) -> dict:
    """Return a redemption's coins to the wallet, keeping the original as history.

    A redemption is reversed once. Repeating the same reversal returns its receipt.
    """
    check_admin(admin_user_id, db)
    reason = reason.strip()
    if len(reason) < 3:
        raise ValueError("A reason of at least three characters is required")
    redemption = db.get(PatientRedemption, redemption_id)
    if redemption is None or redemption.patient_id != patient_id:
        raise LookupError("Redemption not found")
    _lock_wallet(redemption.patient_id, db)
    # Re-read under the wallet lock: another admin may have reversed it meanwhile.
    redemption = db.get(PatientRedemption, redemption_id, populate_existing=True)

    if redemption.status == "reversed":
        if (redemption.reversal_reason, redemption.reversed_by_user_id) == (reason, admin_user_id):
            return _receipt(redemption, db)
        raise RedemptionConflict("This redemption was already reversed")

    balance = _balance(redemption.patient_id, db)
    entry = PointsLedger(
        patient_id=redemption.patient_id,
        points=redemption.points,
        balance_after=balance + redemption.points,
        event_type="redemption_reversal",
        description="Coins returned from a reversed clinic bill",
        policy_version=INR_POLICY_VERSION,
        created_by_user_id=admin_user_id,
        reversal_of_id=redemption.ledger_entry_id,
    )
    db.add(entry)
    db.flush()
    redemption.status = "reversed"
    redemption.reversal_entry_id = entry.id
    redemption.reversed_by_user_id = admin_user_id
    redemption.reversal_reason = reason
    redemption.reversed_at = datetime.now(timezone.utc)
    record_domain_event(db, "patient.redemption_reversed", "patient_redemption", redemption.id,
                        actor_kind="admin", actor_user_id=admin_user_id)
    db.commit()
    db.refresh(redemption)
    return _receipt(redemption, db)


def list_patient_redemptions(patient_id: uuid.UUID, db: Session) -> dict:
    """A wallet's latest redemptions, its balance and the rules an admin checks against."""
    active_wallet = db.scalar(
        select(Patient.id).join(User, User.id == Patient.user_id)
        .where(Patient.id == patient_id, User.role.in_(WALLET_ROLES), User.is_active.is_(True))
    )
    if active_wallet is None:
        raise LookupError("Active patient wallet not found")
    recorder = aliased(User)
    reverser = aliased(User)
    rows = db.execute(
        select(PatientRedemption, recorder.full_name, reverser.full_name)
        .join(recorder, recorder.id == PatientRedemption.created_by_user_id)
        .outerjoin(reverser, reverser.id == PatientRedemption.reversed_by_user_id)
        .where(PatientRedemption.patient_id == patient_id)
        .order_by(PatientRedemption.created_at.desc(), PatientRedemption.id.desc())
        .limit(REDEMPTION_HISTORY_LIMIT)
    ).all()
    balance = _balance(patient_id, db)
    redemptions = []
    for redemption, recorded_by, reversed_by in rows:
        names = {redemption.created_by_user_id: recorded_by}
        if redemption.reversed_by_user_id is not None:
            names[redemption.reversed_by_user_id] = reversed_by
        redemptions.append(_row(redemption, names))
    return {
        "patient_id": str(patient_id),
        "total_points": balance,
        "redeemable_points": redeemable_points(balance),
        "rules": redemption_rules(),
        "redemptions": redemptions,
    }
