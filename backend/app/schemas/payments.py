from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.payment import MAX_PAYMENT_MINOR_UNITS
from app.schemas.single_line_text import SingleLineText


class TreatmentPaymentCreateSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    patient_id: UUID
    treatment_name: SingleLineText = Field(..., min_length=1, max_length=150)
    amount_rupees: Decimal = Field(..., gt=0, le=Decimal(MAX_PAYMENT_MINOR_UNITS) / 100, decimal_places=2)
    payment_reference: SingleLineText = Field(..., min_length=1, max_length=100)
    branch_id: UUID | None = None


class PaymentResponseSchema(BaseModel):
    payment_id: str
    treatment_name: str
    amount_minor_units: int
    currency: str
    status: str
    points_earned: int
    new_points_balance: int
    agent_commission_minor_units: int | None = None
    referral_converted: bool = False


class PaymentRefundSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: SingleLineText = Field(..., min_length=3, max_length=255)


class AdminReferralTreatmentSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_rupees: Decimal = Field(gt=0, le=Decimal(MAX_PAYMENT_MINOR_UNITS) / 100, decimal_places=2)
    patient_coins: int = Field(default=0, strict=True, ge=0, le=0)
    request_id: UUID


class AdminReferralTreatmentResponseSchema(BaseModel):
    payment_id: str
    amount_minor_units: int
    patient_coins: int
    credit_status: Literal["credited", "pending_signup", "none", "refunded"]
    new_points_balance: int | None
    status: Literal["verified", "refunded"]
    can_edit: bool = False
    commission_amount_minor_units: int | None = None
    commission_rate_percent: float | None = None
    commission_status: Literal["pending", "approved", "paid", "reversed"] | None = None


class AdminReferralTreatmentEditSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_rupees: Decimal = Field(gt=0, le=Decimal(MAX_PAYMENT_MINOR_UNITS) / 100, decimal_places=2)
    expected_amount_minor_units: int = Field(strict=True, gt=0, le=MAX_PAYMENT_MINOR_UNITS)
    reason: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=3, max_length=220)]


class PatientPaymentSchema(BaseModel):
    id: UUID
    treatment_name: str
    amount_minor_units: int
    currency: str
    status: str
    payment_reference: str | None
    verified_at: str | None
    refunded_at: str | None
    created_at: str
