from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, String, UniqueConstraint, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base

BOOKED_APPOINTMENT_STATUSES = ("requested", "confirmed", "rescheduled")
_BOOKED_SQL = text("status IN ('requested', 'confirmed', 'rescheduled')")


class Doctor(Base):
    __tablename__ = "doctors"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    branch_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("branches.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    specialization: Mapped[str] = mapped_column(String(120))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))

    __table_args__ = (UniqueConstraint("id", "branch_id", name="uq_doctor_branch_identity"),)


class ConsultationSlot(Base):
    __tablename__ = "consultation_slots"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    doctor_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("doctors.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))

    __table_args__ = (
        CheckConstraint("ends_at > starts_at", name="ck_consultation_slot_time"),
        Index("uq_consultation_slot_doctor_start", "doctor_id", "starts_at", unique=True,
              postgresql_where=text("is_active"), sqlite_where=text("is_active")),
    )


class Appointment(Base):
    __tablename__ = "appointments"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    patient_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("patients.id"), index=True)
    slot_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("consultation_slots.id"), index=True)
    status: Mapped[str] = mapped_column(String(15), default="requested", server_default=text("'requested'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        CheckConstraint(
            "status IN ('requested', 'confirmed', 'rescheduled', 'completed', 'cancelled')",
            name="ck_appointment_status",
        ),
        Index("uq_appointments_booked_slot", "slot_id", unique=True, postgresql_where=_BOOKED_SQL, sqlite_where=_BOOKED_SQL),
    )


class ClinicStaff(Base):
    __tablename__ = "clinic_staff"

    user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id"), primary_key=True)
    branch_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("branches.id"), primary_key=True)
    role: Mapped[str] = mapped_column(String(16))
    doctor_id: Mapped[UUID | None] = mapped_column(Uuid)

    __table_args__ = (
        ForeignKeyConstraint(("doctor_id", "branch_id"), ("doctors.id", "doctors.branch_id")),
        UniqueConstraint("doctor_id", name="uq_clinic_staff_doctor"),
        CheckConstraint(
            "(role = 'doctor' AND doctor_id IS NOT NULL) OR "
            "(role IN ('branch_admin', 'receptionist') AND doctor_id IS NULL)",
            name="ck_clinic_staff_role",
        ),
    )
