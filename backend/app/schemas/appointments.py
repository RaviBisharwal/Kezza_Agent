from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, StringConstraints, field_validator

from app.schemas.single_line_text import SingleLineText

AppointmentStatus = Literal["requested", "confirmed", "rescheduled", "completed", "cancelled"]
StaffRole = Literal["doctor", "branch_admin", "receptionist"]


class DoctorCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    branch_id: UUID
    name: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    specialization: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class DoctorResponse(BaseModel):
    id: UUID
    name: str
    specialization: str
    branch_id: UUID
    branch_name: str
    is_active: bool


class DoctorUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)] | None = None
    specialization: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)] | None = None
    is_active: bool | None = None


class SlotCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    starts_at: AwareDatetime
    ends_at: AwareDatetime


class SlotResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    starts_at: datetime
    ends_at: datetime

    @field_validator("starts_at", "ends_at")
    @classmethod
    def utc_dates(cls, value: datetime) -> datetime:
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


class AppointmentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slot_id: UUID


class AppointmentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["confirmed", "rescheduled", "completed", "cancelled"]
    slot_id: UUID | None = None


class AppointmentResponse(SlotResponse):
    slot_id: UUID
    doctor_id: UUID
    doctor_name: str
    specialization: str
    branch_id: UUID
    branch_name: str
    status: AppointmentStatus
    created_at: datetime

    @field_validator("created_at")
    @classmethod
    def utc_created_at(cls, value: datetime) -> datetime:
        return cls.utc_dates(value)


class StaffAppointmentResponse(AppointmentResponse):
    patient_id: UUID
    patient_name: str


class StaffGrant(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: UUID
    branch_id: UUID
    role: StaffRole
    doctor_id: UUID | None = None


class StaffResponse(StaffGrant):
    model_config = ConfigDict(from_attributes=True)
