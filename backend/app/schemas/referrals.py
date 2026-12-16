import re
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints, field_validator

from app.schemas.auth import INDIAN_MOBILE_PATTERN
from app.schemas.single_line_text import SingleLineText


class ReferralLeadCreateSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    patient_name: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=2, max_length=150)]
    patient_phone_e164: str = Field(..., pattern=INDIAN_MOBILE_PATTERN)
    preferred_branch_id: UUID | None = None
    service_interest: Annotated[SingleLineText, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    referral_date: date | None = None
    visit_date: date | None = None
    follow_up_consent: StrictBool = False
    sheet_export_consent: StrictBool = False

    @field_validator("referral_date", "visit_date", mode="before")
    @classmethod
    def validate_date(cls, value: object) -> object:
        if value is None or type(value) is date:
            return value
        if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            raise ValueError("Use YYYY-MM-DD for the referral date.")
        return date.fromisoformat(value)


class ReferralResponseSchema(BaseModel):
    id: str
    patient_name: str
    patient_phone_e164: str
    referring_agent_id: str
    status: str
    service_interest: str | None = None
    referral_date: date
    visit_date: date | None = None
    created_at: str
    converted_at: str | None = None


class CreatedReferralSchema(ReferralResponseSchema):
    referral_points_awarded: int
    sheet_export_state: Literal["not_requested", "queued", "awaiting_configuration"]


class AgentReferralCodeSchema(BaseModel):
    agent_code: str
    referral_link: str
    total_referrals: int
    converted_count: int
    # The code this partner signed up with. Their sponsor's name and phone are never included.
    sponsor_code: str | None


class PartnerNetworkMemberSchema(BaseModel):
    """A partner recruited directly by the signed-in partner. Contact details are never included."""

    agent_code: str
    full_name: str
    status: str
    joined_at: datetime
    total_referrals: int
    converted_count: int


class BranchOptionSchema(BaseModel):
    branch_id: UUID
    code: str
    name: str
    city: str


class PatientAttributionSchema(BaseModel):
    has_referral: bool
    message: str | None = None
    referring_agent_code: str | None = None
    status: str | None = None
    converted_at: str | None = None
