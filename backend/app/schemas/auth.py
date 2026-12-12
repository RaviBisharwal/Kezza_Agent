from typing import Annotated, Literal

from pydantic import UUID4, BaseModel, Field, StringConstraints

INDIAN_MOBILE_PATTERN = r"^\+91[6-9][0-9]{9}$"
ADMIN_PASSWORD_MIN_LENGTH = 6
ADMIN_PASSWORD_MAX_LENGTH = 128
ADMIN_NEW_PASSWORD_MIN_LENGTH = 15
SIX_DIGIT_CODE_PATTERN = r"^[0-9]{6}$"


class OtpRequestSchema(BaseModel):
    phone_e164: str = Field(
        ...,
        pattern=INDIAN_MOBILE_PATTERN,
        description="Indian mobile number in E.164 format, e.g. +919876543210",
    )


class OtpVerifySchema(BaseModel):
    phone_e164: str = Field(..., pattern=INDIAN_MOBILE_PATTERN)
    otp_code: str = Field(..., pattern=SIX_DIGIT_CODE_PATTERN, description="6-digit verification code")


class UserRegisterSchema(BaseModel):
    phone_e164: str = Field(..., pattern=INDIAN_MOBILE_PATTERN)
    registration_token: str = Field(
        ..., min_length=1, max_length=512,
        description="Proof of phone verification, returned by /auth/otp/verify when registration is needed",
    )
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    role: Literal["patient", "agent"] = "patient"
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=255)] | None = None
    referral_code: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] | None = None
    patient_invitation_code: UUID4 | None = None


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
    access_token: str | None
    token_type: str = "bearer"
    user: UserProfileSchema


class AdminPasswordLoginSchema(BaseModel):
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=255)]
    password: str = Field(..., min_length=ADMIN_PASSWORD_MIN_LENGTH, max_length=ADMIN_PASSWORD_MAX_LENGTH)
    totp_code: str | None = Field(default=None, pattern=SIX_DIGIT_CODE_PATTERN)
