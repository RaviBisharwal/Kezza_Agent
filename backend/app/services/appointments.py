from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.appointment import Appointment, BOOKED_APPOINTMENT_STATUSES, ClinicStaff, ConsultationSlot, Doctor
from app.models.branch import Branch
from app.models.patient import Patient
from app.models.user import User
from app.schemas.appointments import AppointmentUpdate, DoctorUpdate
from app.services.domain_audit import record_domain_event

_TRANSITIONS = {
    "requested": {"confirmed", "rescheduled", "cancelled"},
    "confirmed": {"rescheduled", "completed", "cancelled"},
    "rescheduled": {"confirmed", "rescheduled", "completed", "cancelled"},
}


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


@dataclass(frozen=True)
class ClinicalScope:
    actor_id: UUID
    super_admin: bool
    memberships: tuple[ClinicStaff, ...]

    def doctor_filter(self):
        if self.super_admin:
            return True
        return or_(*(
            and_(
                Doctor.branch_id == grant.branch_id,
                Doctor.id == grant.doctor_id if grant.role == "doctor" else True,
            )
            for grant in self.memberships
        ))

    def can_manage_doctor(self, branch_id: UUID, doctor_id: UUID | None = None) -> bool:
        return self.super_admin or any(
            grant.branch_id == branch_id
            and (grant.role == "branch_admin" or doctor_id is not None and grant.doctor_id == doctor_id)
            for grant in self.memberships
        )


def load_clinical_scope(user: dict, db: Session) -> ClinicalScope:
    actor_id = UUID(user["id"])
    if user.get("role") == "admin":
        admin = db.get(User, actor_id)
        if admin and admin.is_super_admin:
            return ClinicalScope(actor_id, True, ())
    if user.get("role") in {"admin", "patient"}:
        memberships = tuple(db.scalars(
            select(ClinicStaff)
            .join(Branch, Branch.id == ClinicStaff.branch_id)
            .where(ClinicStaff.user_id == actor_id, Branch.is_active.is_(True))
        ))
        if memberships:
            return ClinicalScope(actor_id, False, memberships)
    raise HTTPException(403, "Clinical access required")


def serialize_doctor(doctor: Doctor, branch_name: str) -> dict:
    return {
        "id": doctor.id,
        "name": doctor.name,
        "specialization": doctor.specialization,
        "branch_id": doctor.branch_id,
        "branch_name": branch_name,
        "is_active": doctor.is_active,
    }


def list_doctors(db: Session, branch_id: UUID | None):
    stmt = (select(Doctor, Branch.name).join(Branch, Branch.id == Doctor.branch_id)
            .where(Doctor.is_active.is_(True), Branch.is_active.is_(True)))
    if branch_id is not None:
        stmt = stmt.where(Doctor.branch_id == branch_id)
    return [serialize_doctor(doctor, branch_name) for doctor, branch_name in db.execute(
        stmt.order_by(Doctor.name, Doctor.id).limit(300)
    )]


def list_staff_doctors(db: Session, scope: ClinicalScope):
    return [serialize_doctor(doctor, branch) for doctor, branch in db.execute(
        select(Doctor, Branch.name).join(Branch, Branch.id == Doctor.branch_id)
        .where(scope.doctor_filter()).order_by(Doctor.name, Doctor.id).limit(300)
    )]


def _active_doctor(db: Session, doctor_id: UUID, *, lock: bool = False) -> Doctor:
    stmt = (select(Doctor).join(Branch, Branch.id == Doctor.branch_id)
            .where(Doctor.id == doctor_id, Doctor.is_active.is_(True), Branch.is_active.is_(True)))
    if lock:
        stmt = stmt.with_for_update(of=Doctor)
    doctor = db.scalar(stmt)
    if doctor is None:
        raise HTTPException(404, "Doctor not found")
    return doctor


def list_slots(db: Session, doctor_id: UUID, before: datetime | None):
    _active_doctor(db, doctor_id)
    booked = select(Appointment.id).where(
        Appointment.slot_id == ConsultationSlot.id, Appointment.status.in_(BOOKED_APPOINTMENT_STATUSES),
    ).exists()
    stmt = select(ConsultationSlot).where(
        ConsultationSlot.doctor_id == doctor_id, ConsultationSlot.is_active.is_(True),
        ConsultationSlot.starts_at > datetime.now(timezone.utc), ~booked,
    )
    if before is not None:
        stmt = stmt.where(ConsultationSlot.starts_at < before)
    return db.scalars(stmt.order_by(ConsultationSlot.starts_at).limit(200)).all()


def create_doctor(db: Session, scope: ClinicalScope, branch_id: UUID, name: str, specialization: str) -> dict:
    if not scope.can_manage_doctor(branch_id):
        raise HTTPException(403, "Branch management access required")
    branch = db.get(Branch, branch_id)
    if branch is None or not branch.is_active:
        raise HTTPException(404, "Branch not found")
    doctor = Doctor(branch_id=branch_id, name=name, specialization=specialization)
    db.add(doctor)
    db.flush()
    record_domain_event(db, "doctor.created", "doctor", doctor.id, actor_kind="clinic_staff", actor_user_id=scope.actor_id)
    db.commit()
    return serialize_doctor(doctor, branch.name)


def edit_doctor(db: Session, scope: ClinicalScope, doctor_id: UUID, changes: DoctorUpdate) -> dict:
    doctor = db.get(Doctor, doctor_id, with_for_update=True)
    if doctor is None or not scope.can_manage_doctor(doctor.branch_id):
        raise HTTPException(404, "Doctor not found")
    values = changes.model_dump(exclude_none=True)
    if not values:
        raise HTTPException(422, "Provide a doctor profile change")
    branch = db.get(Branch, doctor.branch_id)
    if values.get("is_active") is False and doctor.is_active:
        upcoming = db.scalar(select(Appointment.id).join(ConsultationSlot, Appointment.slot_id == ConsultationSlot.id)
                             .where(ConsultationSlot.doctor_id == doctor.id,
                                    Appointment.status.in_(BOOKED_APPOINTMENT_STATUSES),
                                    ConsultationSlot.starts_at > datetime.now(timezone.utc)).limit(1))
        if upcoming is not None:
            raise HTTPException(409, "Resolve upcoming appointments before deactivating this doctor")
    if values.get("is_active") is True and not branch.is_active:
        raise HTTPException(409, "Activate the branch before activating this doctor")
    for field, value in values.items():
        setattr(doctor, field, value)
    record_domain_event(db, "doctor.updated", "doctor", doctor.id, actor_kind="clinic_staff", actor_user_id=scope.actor_id)
    db.commit()
    return serialize_doctor(doctor, branch.name)


def create_slot(db: Session, scope: ClinicalScope, doctor_id: UUID, starts_at: datetime, ends_at: datetime):
    if starts_at <= datetime.now(timezone.utc) or ends_at <= starts_at:
        raise HTTPException(422, "Slot must start in the future and end after it starts")
    doctor = _active_doctor(db, doctor_id, lock=True)
    if not scope.can_manage_doctor(doctor.branch_id, doctor.id):
        raise HTTPException(404, "Doctor not found")
    overlapping = db.scalar(select(ConsultationSlot.id).where(
        ConsultationSlot.doctor_id == doctor.id,
        ConsultationSlot.is_active.is_(True),
        ConsultationSlot.starts_at < ends_at,
        ConsultationSlot.ends_at > starts_at,
    ).limit(1))
    if overlapping is not None:
        raise HTTPException(409, "Doctor already has a slot during that time")
    slot = ConsultationSlot(doctor_id=doctor.id, starts_at=_utc(starts_at), ends_at=_utc(ends_at))
    db.add(slot)
    db.flush()
    record_domain_event(db, "consultation_slot.created", "consultation_slot", slot.id,
                        actor_kind="clinic_staff", actor_user_id=scope.actor_id)
    db.commit()
    return slot


def withdraw_slot(db: Session, scope: ClinicalScope, doctor_id: UUID, slot_id: UUID) -> None:
    doctor = _active_doctor(db, doctor_id, lock=True)
    if not scope.can_manage_doctor(doctor.branch_id, doctor.id):
        raise HTTPException(404, "Doctor not found")
    slot = db.get(ConsultationSlot, slot_id, with_for_update=True)
    if slot is None or slot.doctor_id != doctor.id:
        raise HTTPException(404, "Consultation slot not found")
    if not slot.is_active:
        return
    booked = db.scalar(select(Appointment.id).where(
        Appointment.slot_id == slot.id, Appointment.status.in_(BOOKED_APPOINTMENT_STATUSES),
    ).limit(1))
    if booked is not None:
        raise HTTPException(409, "Resolve the booked appointment before withdrawing its slot")
    slot.is_active = False
    record_domain_event(db, "consultation_slot.withdrawn", "consultation_slot", slot.id,
                        actor_kind="clinic_staff", actor_user_id=scope.actor_id)
    db.commit()


def _appointment_rows():
    return (select(Appointment, ConsultationSlot, Doctor, Branch, User.full_name)
            .join(ConsultationSlot, Appointment.slot_id == ConsultationSlot.id)
            .join(Doctor, ConsultationSlot.doctor_id == Doctor.id)
            .join(Branch, Doctor.branch_id == Branch.id)
            .join(Patient, Appointment.patient_id == Patient.id)
            .join(User, Patient.user_id == User.id))


def _serialize_appointment(row, *, clinical: bool = False) -> dict:
    appointment, slot, doctor, branch, patient_name = row
    result = {
        "id": appointment.id,
        "slot_id": slot.id,
        "doctor_id": doctor.id,
        "doctor_name": doctor.name,
        "specialization": doctor.specialization,
        "branch_id": branch.id,
        "branch_name": branch.name,
        "starts_at": slot.starts_at,
        "ends_at": slot.ends_at,
        "status": appointment.status,
        "created_at": appointment.created_at,
    }
    if clinical:
        result.update(patient_id=appointment.patient_id, patient_name=patient_name)
    return result


def list_patient_appointments(db: Session, patient: Patient, upcoming: bool, limit: int, offset: int):
    stmt = _appointment_rows().where(Appointment.patient_id == patient.id)
    if upcoming:
        stmt = stmt.where(
            Appointment.status.in_(BOOKED_APPOINTMENT_STATUSES),
            ConsultationSlot.starts_at > datetime.now(timezone.utc),
        ).order_by(ConsultationSlot.starts_at, Appointment.id)
    else:
        stmt = stmt.order_by(ConsultationSlot.starts_at.desc(), Appointment.id)
    return [_serialize_appointment(row) for row in db.execute(stmt.limit(limit).offset(offset))]


def list_staff_appointments(db: Session, scope: ClinicalScope, branch_id, appointment_status, limit: int, offset: int):
    stmt = _appointment_rows().where(scope.doctor_filter())
    if branch_id is not None:
        stmt = stmt.where(Doctor.branch_id == branch_id)
    if appointment_status is not None:
        stmt = stmt.where(Appointment.status == appointment_status)
    stmt = stmt.order_by(ConsultationSlot.starts_at.desc(), Appointment.id).limit(limit).offset(offset)
    return [_serialize_appointment(row, clinical=True) for row in db.execute(stmt)]


def _lock_patient(db: Session, patient_id: UUID) -> None:
    db.scalar(select(Patient.id).where(Patient.id == patient_id).with_for_update())


def _lock_available_slot(db: Session, slot_id: UUID, patient_id: UUID, skip_appointment: UUID | None = None):
    doctor_id = db.scalar(select(ConsultationSlot.doctor_id).where(ConsultationSlot.id == slot_id))
    if doctor_id is None:
        raise HTTPException(404, "Consultation slot not found")
    doctor = _active_doctor(db, doctor_id, lock=True)
    slot = db.get(ConsultationSlot, slot_id, with_for_update=True)
    if slot is None or not slot.is_active or _utc(slot.starts_at) <= datetime.now(timezone.utc):
        raise HTTPException(404, "Consultation slot not found")
    conflicts = (
        select(Appointment).join(ConsultationSlot, Appointment.slot_id == ConsultationSlot.id)
        .where(Appointment.status.in_(BOOKED_APPOINTMENT_STATUSES),
               or_(Appointment.slot_id == slot.id,
                   and_(Appointment.patient_id == patient_id,
                        ConsultationSlot.starts_at < slot.ends_at, ConsultationSlot.ends_at > slot.starts_at)))
        .order_by((Appointment.slot_id == slot.id).desc()).limit(1)
    )
    if skip_appointment is not None:
        conflicts = conflicts.where(Appointment.id != skip_appointment)
    existing = db.scalar(conflicts)
    if existing is not None and (
        skip_appointment is not None or existing.patient_id != patient_id or existing.slot_id != slot.id
    ):
        raise HTTPException(409, "This slot or time is already booked")
    return slot, doctor, existing


def _save_mutation(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "This slot or time is already booked") from exc


def book_appointment(db: Session, patient: Patient, slot_id: UUID) -> dict:
    _lock_patient(db, patient.id)
    slot, _, existing = _lock_available_slot(db, slot_id, patient.id)
    if existing is not None:
        return _serialize_appointment(db.execute(_appointment_rows().where(Appointment.id == existing.id)).one())
    appointment = Appointment(patient_id=patient.id, slot_id=slot.id)
    db.add(appointment)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "This slot or time is already booked") from exc
    record_domain_event(db, "appointment.requested", "appointment", appointment.id,
                        actor_kind="patient", actor_user_id=patient.user_id)
    _save_mutation(db)
    return _serialize_appointment(db.execute(_appointment_rows().where(Appointment.id == appointment.id)).one())


def update_appointment(
    db: Session,
    appointment_id: UUID,
    payload: AppointmentUpdate,
    *,
    patient: Patient | None = None,
    scope: ClinicalScope | None = None,
) -> dict:
    stmt = _appointment_rows().where(Appointment.id == appointment_id).with_for_update(of=Appointment)
    if patient is not None:
        stmt = stmt.where(Appointment.patient_id == patient.id)
    else:
        assert scope is not None
        stmt = stmt.where(scope.doctor_filter())
    row = db.execute(stmt).one_or_none()
    if row is None:
        raise HTTPException(404, "Appointment not found")
    appointment, old_slot, old_doctor, _, _ = row
    target = payload.status
    if patient is not None and target not in {"cancelled", "rescheduled"}:
        raise HTTPException(403, "Patients can reschedule or cancel their appointments")
    if target == "completed" and scope is not None and not scope.can_manage_doctor(old_doctor.branch_id, old_doctor.id):
        raise HTTPException(403, "Doctor or branch management access required")
    if (target == "rescheduled") != (payload.slot_id is not None):
        raise HTTPException(422, "Provide a new slot when rescheduling")
    if target == appointment.status and target != "rescheduled":
        return _serialize_appointment(row, clinical=scope is not None)
    if target not in _TRANSITIONS.get(appointment.status, ()):
        raise HTTPException(409, "This appointment cannot move to that status")
    if _utc(old_slot.starts_at) <= datetime.now(timezone.utc) and target != "completed":
        raise HTTPException(409, "The appointment has already started")
    if target == "completed" and _utc(old_slot.starts_at) > datetime.now(timezone.utc):
        raise HTTPException(409, "The appointment has not started")

    if payload.slot_id is not None:
        if payload.slot_id == old_slot.id:
            if appointment.status == "rescheduled":
                return _serialize_appointment(row, clinical=scope is not None)
            raise HTTPException(422, "Choose a different slot")
        _lock_patient(db, appointment.patient_id)
        slot, doctor, _ = _lock_available_slot(db, payload.slot_id, appointment.patient_id, appointment.id)
        if doctor.id != old_doctor.id:
            raise HTTPException(422, "Choose another slot with the same doctor")
        appointment.slot_id = slot.id
    appointment.status = target
    record_domain_event(db, f"appointment.{target}", "appointment", appointment.id,
                        actor_kind="patient" if patient is not None else "clinic_staff",
                        actor_user_id=patient.user_id if patient is not None else scope.actor_id)
    _save_mutation(db)
    return _serialize_appointment(db.execute(_appointment_rows().where(Appointment.id == appointment.id)).one(),
                                  clinical=scope is not None)
