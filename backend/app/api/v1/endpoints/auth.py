# pyright: reportMissingImports=false
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.config import ALLOW_PUBLIC_AGENT_REGISTRATION, APP_ENV
from app.services.session_service import issue_access_token, session_response
from app.services.sms import SmsDeliveryError, SmsNotConfigured
from app.schemas.auth import (
    AdminPasswordLoginSchema,
    OtpRequestSchema,
    OtpVerifySchema,
    TokenResponseSchema,
    UserProfileSchema,
    UserRegisterSchema,
)
from app.services.auth_service import (
    AdminCredentialsRejected,
    authenticate_admin,
    build_user_profile,
    create_registration_token,
    get_current_user,
    get_user_by_phone,
    has_registration_proof,
    lock_otp_phone,
    OTP_RESEND_COOLDOWN,
    OtpAttemptsExceeded,
    OtpRequestRateLimited,
    PublicAgentRegistrationDisabled,
    register_user,
    request_otp,
    verify_otp_challenge,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/otp/request")
def request_otp_endpoint(payload: OtpRequestSchema, db: Session = Depends(get_db)):
    """
    Step 1: Request 6-digit OTP for mobile verification.
    """
    try:
        code = request_otp(payload.phone_e164, db)
    except OtpRequestRateLimited as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        )
    except SmsNotConfigured as exc:
        detail = "We could not send the verification code. Please try again in a moment."
        if APP_ENV in {"development", "test"}:
            detail = str(exc)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail) from exc
    except SmsDeliveryError:
        # The provider's reason is logged; the caller only learns that it can try again.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="We could not send the verification code. Please try again in a moment.",
        )
    response = {
        "status": "success",
        "message": "Verification code requested",
        "resend_after_seconds": int(OTP_RESEND_COOLDOWN.total_seconds()),
    }
    # Only the fixed development code is ever shown. A code sent by SMS never is.
    if APP_ENV == "development" and code is not None:
        response["dev_code"] = code
    return response


@router.post("/otp/verify")
def verify_otp_endpoint(
    payload: OtpVerifySchema,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """
    Step 2: Verify OTP. Returns JWT and user profile if existing,
    or signals that registration is required.
    """
    invalid_code = HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Invalid or expired verification code",
    )
    lock_otp_phone(payload.phone_e164, db)
    user = get_user_by_phone(payload.phone_e164, db, for_update=True)
    if user and user.role == "admin":
        # A phone code must never sign in an administrator, even a correct one
        # from a challenge that predates the account becoming an admin.
        raise invalid_code
    try:
        challenge = verify_otp_challenge(payload.phone_e164, payload.otp_code, db, commit_success=False)
    except OtpAttemptsExceeded as exc:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc))

    if challenge is None:
        raise invalid_code

    if not user:
        registration_token = create_registration_token(payload.phone_e164, challenge)
        db.commit()
        return {
            "status": "needs_registration",
            "phone_e164": payload.phone_e164,
            "registration_token": registration_token,
            "allowed_registration_roles": ["patient", "agent"] if ALLOW_PUBLIC_AGENT_REGISTRATION else ["patient"],
            "message": "User not registered. Please complete registration.",
        }
    if not user.is_active:
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is inactive. Contact Kezza support.",
        )

    profile = build_user_profile(user, db)
    token = issue_access_token(user, db)
    db.commit()
    return {
        "status": "success",
        "access_token": session_response(request, response, token),
        "token_type": "bearer",
        "user": profile,
    }


@router.post("/admin/login", response_model=TokenResponseSchema)
def admin_password_login_endpoint(
    payload: AdminPasswordLoginSchema,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """
    Administrator sign in with email, password and authenticator code.
    """
    try:
        token, profile = authenticate_admin(
            email=payload.email,
            password=payload.password,
            db=db,
            totp_code=payload.totp_code,
        )
        return TokenResponseSchema(
            access_token=session_response(request, response, token),
            user=UserProfileSchema(**profile),
        )
    except AdminCredentialsRejected as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc


@router.post("/register", response_model=TokenResponseSchema)
def register_endpoint(
    payload: UserRegisterSchema,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """
    Step 3: Register user account. If patient signs up with referral_code,
    locks attribution to the referring agent.
    """
    lock_otp_phone(payload.phone_e164, db)
    if not has_registration_proof(payload.phone_e164, payload.registration_token, db):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Verify the mobile number before completing registration",
        )
    if get_user_by_phone(payload.phone_e164, db):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This mobile number already has an account. Verify the number to sign in.",
        )

    try:
        token, profile = register_user(
            phone_e164=payload.phone_e164,
            full_name=payload.full_name,
            role=payload.role,
            email=payload.email,
            referral_code=payload.referral_code,
            db=db,
            patient_invitation_code=payload.patient_invitation_code,
        )
        return TokenResponseSchema(
            access_token=session_response(request, response, token),
            user=UserProfileSchema(**profile),
        )
    except PublicAgentRegistrationDisabled as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as e:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This mobile number already has an account. Verify the number to sign in.",
        )


@router.get("/me", response_model=UserProfileSchema)
def get_me_endpoint(current_user: dict = Depends(get_current_user)):
    """
    Returns current authenticated user profile.
    """
    return UserProfileSchema(**current_user)
