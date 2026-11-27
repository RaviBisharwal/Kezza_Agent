import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StrictBool, StringConstraints, field_validator

from app.schemas.auth import INDIAN_MOBILE_PATTERN


class ReferralLeadCreateSchema(BaseModel):
    patient_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=150)]
    patient_phone_e164: str = Field(..., pattern=INDIAN_MOBILE_PATTERN)
    preferred_branch_id: str | None = None
    service_interest: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    referral_date: date | None = None
    sheet_export_consent: StrictBool = False

    @field_validator("referral_date", mode="before")
    @classmethod
    def validate_referral_date(cls, value: object) -> object:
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
