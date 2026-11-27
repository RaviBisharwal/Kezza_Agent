from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

INDIAN_MOBILE_PATTERN = r"^\+91[6-9][0-9]{9}$"
ADMIN_PASSWORD_MIN_LENGTH = 6
ADMIN_PASSWORD_MAX_LENGTH = 128


class OtpRequestSchema(BaseModel):
    phone_e164: str = Field(
        ...,
        pattern=INDIAN_MOBILE_PATTERN,
        description="Indian mobile number in E.164 format, e.g. +919876543210",
    )


class OtpVerifySchema(BaseModel):
    phone_e164: str = Field(..., pattern=INDIAN_MOBILE_PATTERN)
    otp_code: str = Field(..., pattern=r"^\d{6}$", description="6-digit verification code")


class UserRegisterSchema(BaseModel):
    phone_e164: str = Field(..., pattern=INDIAN_MOBILE_PATTERN)
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    role: Literal["patient", "agent"] = "patient"
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=255)] | None = None
    referral_code: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] | None = None


class UserProfileSchema(BaseModel):
    id: str
    phone_e164: str
    full_name: str
    email: str | None = None
    role: str
    agent_code: str | None = None
    patient_id: str | None = None
    agent_id: str | None = None
    is_active: bool = True


class TokenResponseSchema(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserProfileSchema


class AdminPasswordLoginSchema(BaseModel):
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=255)]
    password: str = Field(..., min_length=ADMIN_PASSWORD_MIN_LENGTH, max_length=ADMIN_PASSWORD_MAX_LENGTH)
