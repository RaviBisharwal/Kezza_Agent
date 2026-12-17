"""Delete a patient's or partner's own account: what identifies them goes, the clinic's financial records stay."""

from datetime import datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models.agent import Agent
from app.models.appointment import BOOKED_APPOINTMENT_STATUSES, Appointment, ClinicStaff, ConsultationSlot
from app.models.patient import Patient
from app.models.referral import Referral
from app.models.user import DELETED_PHONE_PREFIX, User
from app.services.auth_service import lock_otp_phone
from app.services.domain_audit import record_domain_event
from app.services.referral_lock import lock_referral_phone
from app.services.session_service import revoke_user_sessions

DELETED_NAME = "Deleted account"


def delete_account(user: User, db: Session) -> None:
    """Close the account for good and free its mobile number.

    Payments, coins, commissions and the audit log refer to this account, so its row stays, without a
    name or number. Administrators are managed on the server and cannot delete themselves here.
    """
    # Sign-in, registration and recording a treatment take these locks in the same order.
    lock_otp_phone(user.phone_e164, db)
    lock_referral_phone(db, user.phone_e164)
    db.refresh(user, with_for_update=True)
    if user.role == "admin":
        raise PermissionError("Administrator accounts cannot be deleted in the app")
    if not user.is_active:
        return  # A second tap: the first request already deleted the account.

    # Locked before their times are read, so an appointment the clinic is moving right now is not missed.
    booked = db.scalars(
        select(Appointment)
        .join(Patient, Patient.id == Appointment.patient_id)
        .where(Patient.user_id == user.id, Appointment.status.in_(BOOKED_APPOINTMENT_STATUSES))
        .with_for_update(of=Appointment)
    ).all()
    upcoming_slots = set(db.scalars(
        select(ConsultationSlot.id).where(
            ConsultationSlot.id.in_([appointment.slot_id for appointment in booked]),
            ConsultationSlot.starts_at > datetime.now(timezone.utc),
        )
    ))
    for appointment in booked:
        if appointment.slot_id in upcoming_slots:
            appointment.status = "cancelled"
            record_domain_event(db, "appointment.cancelled", "appointment", appointment.id,
                                actor_kind="patient", actor_user_id=user.id)
    for staff in db.scalars(select(ClinicStaff).where(ClinicStaff.user_id == user.id)).all():
        db.delete(staff)
        record_domain_event(db, "clinic_staff.revoked", "clinic_staff", user.id,
                            actor_kind=user.role, actor_user_id=user.id)

    # The lead and the account get the same placeholder, so a partner's own lead still counts as their own.
    removed_phone = f"{DELETED_PHONE_PREFIX}{user.id.hex[:12]}"
    db.execute(update(Referral).where(Referral.patient_user_id == user.id)
               .values(patient_name=DELETED_NAME, patient_phone_e164=removed_phone))
    db.execute(update(Agent).where(Agent.user_id == user.id).values(status="inactive"))
    user.full_name = DELETED_NAME
    user.phone_e164 = removed_phone
    user.email = None
    user.is_active = False
    revoke_user_sessions(db, user.id)
    record_domain_event(db, "account.deleted", "user", user.id, actor_kind=user.role, actor_user_id=user.id)
    db.commit()
