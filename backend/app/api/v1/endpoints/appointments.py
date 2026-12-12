from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import AwareDatetime
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.appointment import ClinicStaff, Doctor
from app.models.branch import Branch
from app.models.patient import Patient
from app.models.user import WALLET_ROLES, User
from app.schemas.appointments import (
    AppointmentCreate, AppointmentResponse, AppointmentStatus, AppointmentUpdate, DoctorCreate,
    DoctorResponse, DoctorUpdate, SlotCreate, SlotResponse, StaffAppointmentResponse, StaffGrant, StaffResponse,
)
from app.services.access_control import get_session_patient
from app.services.appointments import (
    ClinicalScope, book_appointment, create_doctor, create_slot, edit_doctor, list_doctors,
    list_patient_appointments, list_slots, list_staff_appointments, list_staff_doctors,
    load_clinical_scope, update_appointment, withdraw_slot,
)
from app.services.auth_service import get_current_user
from app.services.domain_audit import record_domain_event

router = APIRouter(tags=["Doctors and appointments"])


def _scope(user: dict = Depends(get_current_user), db: Session = Depends(get_db)):
    return load_clinical_scope(user, db)


def _super_scope(scope: ClinicalScope = Depends(_scope)) -> ClinicalScope:
    if not scope.super_admin:
        raise HTTPException(403, "Super admin access required")
    return scope


def _directory_access(user: dict = Depends(get_current_user)) -> None:
    # Referral partners who also opened a patient wallet book appointments like any patient.
    has_wallet = user.get("role") in WALLET_ROLES and user.get("patient_id") is not None
    if user.get("role") not in {"admin", "patient"} and not has_wallet:
        raise HTTPException(403, "Patient or clinic account required")


@router.get("/doctors", response_model=list[DoctorResponse])
def doctors(branch_id: UUID | None = None, _user: None = Depends(_directory_access), db: Session = Depends(get_db)):
    return list_doctors(db, branch_id)


@router.get("/doctors/{doctor_id}/slots", response_model=list[SlotResponse])
def available_slots(
    doctor_id: UUID,
    before: AwareDatetime | None = None,
    _user: None = Depends(_directory_access),
    db: Session = Depends(get_db),
):
    return list_slots(db, doctor_id, before)


@router.get("/appointments", response_model=list[AppointmentResponse])
def my_appointments(
    upcoming: bool = False,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10_000),
    patient: Patient = Depends(get_session_patient),
    db: Session = Depends(get_db),
):
    return list_patient_appointments(db, patient, upcoming, limit, offset)


@router.post("/appointments", response_model=AppointmentResponse, status_code=201)
def make_appointment(payload: AppointmentCreate, patient: Patient = Depends(get_session_patient),
                     db: Session = Depends(get_db)):
    return book_appointment(db, patient, payload.slot_id)


@router.patch("/appointments/{appointment_id}", response_model=AppointmentResponse)
def change_my_appointment(appointment_id: UUID, payload: AppointmentUpdate,
                          patient: Patient = Depends(get_session_patient), db: Session = Depends(get_db)):
    return update_appointment(db, appointment_id, payload, patient=patient)


@router.get("/admin/clinical/scope")
def clinical_scope(scope: ClinicalScope = Depends(_scope), db: Session = Depends(get_db)):
    stmt = select(Branch.id, Branch.name, Branch.city).where(Branch.is_active.is_(True))
    if not scope.super_admin:
        stmt = stmt.where(Branch.id.in_(grant.branch_id for grant in scope.memberships))
    branches = db.execute(stmt.order_by(Branch.name, Branch.id)).mappings().all()
    return {
        "super_admin": scope.super_admin,
        "memberships": [StaffResponse.model_validate(row) for row in scope.memberships],
        "branches": [dict(branch) for branch in branches],
    }


@router.get("/admin/appointments", response_model=list[StaffAppointmentResponse])
def operations_appointments(
    branch_id: UUID | None = None,
    status: AppointmentStatus | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10_000),
    scope: ClinicalScope = Depends(_scope),
    db: Session = Depends(get_db),
):
    return list_staff_appointments(db, scope, branch_id, status, limit, offset)


@router.patch("/admin/appointments/{appointment_id}", response_model=StaffAppointmentResponse)
def change_operations_appointment(appointment_id: UUID, payload: AppointmentUpdate,
                                  scope: ClinicalScope = Depends(_scope), db: Session = Depends(get_db)):
    return update_appointment(db, appointment_id, payload, scope=scope)


@router.post("/admin/doctors", response_model=DoctorResponse, status_code=201)
def register_doctor(payload: DoctorCreate, scope: ClinicalScope = Depends(_scope), db: Session = Depends(get_db)):
    return create_doctor(db, scope, payload.branch_id, payload.name, payload.specialization)


@router.get("/admin/doctors", response_model=list[DoctorResponse])
def operations_doctors(scope: ClinicalScope = Depends(_scope), db: Session = Depends(get_db)):
    return list_staff_doctors(db, scope)


@router.patch("/admin/doctors/{doctor_id}", response_model=DoctorResponse)
def change_doctor(doctor_id: UUID, payload: DoctorUpdate,
                  scope: ClinicalScope = Depends(_scope), db: Session = Depends(get_db)):
    return edit_doctor(db, scope, doctor_id, payload)


@router.post("/admin/doctors/{doctor_id}/slots", response_model=SlotResponse, status_code=201)
def add_slot(doctor_id: UUID, payload: SlotCreate, scope: ClinicalScope = Depends(_scope), db: Session = Depends(get_db)):
    return create_slot(db, scope, doctor_id, payload.starts_at, payload.ends_at)


@router.delete("/admin/doctors/{doctor_id}/slots/{slot_id}", status_code=204)
def remove_slot(doctor_id: UUID, slot_id: UUID, scope: ClinicalScope = Depends(_scope), db: Session = Depends(get_db)):
    withdraw_slot(db, scope, doctor_id, slot_id)
    return Response(status_code=204)


@router.get("/admin/clinical/staff", response_model=list[StaffResponse])
def clinical_staff(_scope: ClinicalScope = Depends(_super_scope), db: Session = Depends(get_db)):
    return db.scalars(select(ClinicStaff).order_by(ClinicStaff.branch_id, ClinicStaff.user_id).limit(500)).all()


@router.put("/admin/clinical/staff", response_model=StaffResponse)
def grant_clinical_staff(payload: StaffGrant, scope: ClinicalScope = Depends(_super_scope), db: Session = Depends(get_db)):
    user = db.get(User, payload.user_id)
    branch = db.get(Branch, payload.branch_id)
    if (
        user is None or not user.is_active or user.role not in {"patient", "admin"}
        or branch is None or not branch.is_active
    ):
        raise HTTPException(404, "Eligible user or branch not found")
    if (payload.role == "doctor") != (payload.doctor_id is not None):
        raise HTTPException(422, "Doctor staff must be associated with a doctor profile")
    if payload.doctor_id is not None:
        doctor = db.get(Doctor, payload.doctor_id)
        if doctor is None or not doctor.is_active or doctor.branch_id != branch.id:
            raise HTTPException(422, "Choose an active doctor from the assigned branch")

    staff = db.get(ClinicStaff, (user.id, branch.id), with_for_update=True)
    if staff is None:
        staff = ClinicStaff(user_id=user.id, branch_id=branch.id)
        db.add(staff)
    elif staff.role == payload.role and staff.doctor_id == payload.doctor_id:
        return staff
    staff.role = payload.role
    staff.doctor_id = payload.doctor_id
    record_domain_event(db, "clinic_staff.granted", "clinic_staff", user.id,
                        actor_kind="admin", actor_user_id=scope.actor_id)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Clinical access changed; reload and try again") from exc
    return staff


@router.delete("/admin/clinical/staff/{user_id}/{branch_id}", status_code=204)
def revoke_clinical_staff(user_id: UUID, branch_id: UUID, scope: ClinicalScope = Depends(_super_scope),
                          db: Session = Depends(get_db)):
    staff = db.get(ClinicStaff, (user_id, branch_id), with_for_update=True)
    if staff is not None:
        db.delete(staff)
        record_domain_event(db, "clinic_staff.revoked", "clinic_staff", user_id,
                            actor_kind="admin", actor_user_id=scope.actor_id)
        db.commit()
    return Response(status_code=204)
