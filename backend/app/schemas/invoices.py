from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.payment import MAX_PAYMENT_MINOR_UNITS
from app.schemas.single_line_text import SingleLineText

InvoiceStatus = Literal["draft", "pending_payment", "partially_paid", "paid", "cancelled", "refunded"]
PositiveMinorUnits = Annotated[int, Field(strict=True, gt=0, le=MAX_PAYMENT_MINOR_UNITS)]


class InvoiceCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    patient_id: UUID
    branch_id: UUID
    treatment_name: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    amount_minor_units: PositiveMinorUnits
    request_id: UUID
    status: Literal["draft", "pending_payment"] = "pending_payment"


class InvoiceCollectionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    payment_reference: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    amount_minor_units: PositiveMinorUnits


class InvoiceResponse(BaseModel):
    id: UUID
    branch_id: UUID
    branch_name: str
    treatment_name: str
    total_minor_units: int
    collected_minor_units: int
    currency: Literal["INR"] = "INR"
    status: InvoiceStatus
    created_at: datetime
    updated_at: datetime


class AdminInvoiceResponse(InvoiceResponse):
    patient_id: UUID
    patient_name: str
    payment_id: UUID | None
