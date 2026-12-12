from datetime import date
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from app.models.payment import MAX_PAYMENT_MINOR_UNITS
from app.schemas.single_line_text import SingleLineText

# The pending queue shows at most this many commissions, and a batch may approve no more.
COMMISSION_BATCH_LIMIT = 100


class AdminPointsGrantSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    points: int = Field(..., strict=True, gt=0, le=1_000_000)
    reason: SingleLineText = Field(..., min_length=3, max_length=220)
    request_id: UUID = Field(..., description="Idempotency key: repeating a request with the same id credits once")


class AdminPatientRedemptionSchema(BaseModel):
    """Coins a patient uses on one clinic bill; the service checks the redemption rules."""

    model_config = ConfigDict(extra="forbid")

    points: int = Field(..., strict=True, gt=0, le=100_000_000)
    bill_amount_rupees: Decimal = Field(..., gt=0, le=Decimal(MAX_PAYMENT_MINOR_UNITS) / 100, decimal_places=2)
    bill_reference: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, max_length=100)] | None = None
    request_id: UUID = Field(..., description="Idempotency key: repeating a request with the same id redeems once")


class AdminRedemptionReversalSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=3, max_length=220)]


class AdminBranchCreateSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(pattern=r"^[A-Z0-9][A-Z0-9_-]{0,29}$")
    name: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    city: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]

    @field_validator("code", mode="before")
    @classmethod
    def normalize_code(cls, value: object) -> object:
        return value.strip().upper() if isinstance(value, str) else value


class AdminReferralBranchSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    branch_id: UUID | None


class AdminReferralEditSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    patient_name: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=2, max_length=150)]
    service_interest: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)] | None
    visit_date: date | None
    branch_id: UUID | None


class AdminCommissionApprovalSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_amount_minor_units: int = Field(strict=True, ge=0, le=2_147_483_647)


class AdminReviewedCommissionSchema(AdminCommissionApprovalSchema):
    commission_id: UUID


class AdminCommissionBatchApprovalSchema(BaseModel):
    """Exactly the commissions an administrator reviewed, each with the amount they saw."""

    model_config = ConfigDict(extra="forbid")

    commissions: list[AdminReviewedCommissionSchema] = Field(..., min_length=1, max_length=COMMISSION_BATCH_LIMIT)

    @model_validator(mode="after")
    def reject_duplicates(self):
        ids = [item.commission_id for item in self.commissions]
        if len(set(ids)) != len(ids):
            raise ValueError("List each commission only once")
        return self

