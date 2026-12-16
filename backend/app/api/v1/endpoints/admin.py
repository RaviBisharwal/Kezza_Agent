import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.v1.endpoints.agent_rewards import admin_router as agent_rewards_router
from app.database import get_db
from app.schemas.admin import (
    AdminBranchCreateSchema, AdminCommissionApprovalSchema, AdminCommissionBatchApprovalSchema,
    AdminPatientRedemptionSchema, AdminPointsGrantSchema, AdminRedemptionReversalSchema, AdminReferralBranchSchema,
    AdminReferralEditSchema,
)
from app.schemas.payments import AdminReferralTreatmentEditSchema, AdminReferralTreatmentResponseSchema, AdminReferralTreatmentSchema
from app.schemas.single_line_text import SingleLineText
from app.services.admin_service import (
    PointsGrantConflict,
    approve_commission,
    approve_reviewed_commissions,
    assign_referral_branch,
    create_branch,
    edit_referral_record,
    get_admin_overview,
    list_admin_referrals,
    list_admin_agents,
    list_branch_financials,
    grant_patient_points,
    list_patient_treatments,
    list_pending_commissions,
    search_patients,
)
from app.services.auth_service import get_current_admin
from app.services.patient_redemption_service import (
    RedemptionConflict,
    list_patient_redemptions,
    redeem_patient_points,
    reverse_patient_redemption,
)
from app.services.payment_service import ReferralTreatmentConflict, correct_referral_treatment, record_referral_treatment

router = APIRouter(prefix="/admin", tags=["Administrator"], dependencies=[Depends(get_current_admin)])
router.include_router(agent_rewards_router)


@router.get("/overview")
def get_admin_overview_endpoint(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=422, detail="start_date must be before or equal to end_date")
    return get_admin_overview(db, start_date=start_date, end_date=end_date)


@router.get("/referrals")
def get_admin_referrals_endpoint(
    db: Session = Depends(get_db),
):
    return list_admin_referrals(db)


@router.get("/agents")
def get_admin_agents_endpoint(
    query: SingleLineText | None = Query(default=None, max_length=150),
    offset: int = Query(default=0, ge=0, le=50_000),
    limit: int = Query(default=500, ge=1, le=500),
    db: Session = Depends(get_db),
):
    return list_admin_agents(db, query=query, offset=offset, limit=limit)


@router.patch("/referrals/{referral_id}")
def edit_admin_referral(referral_id: uuid.UUID, payload: AdminReferralEditSchema,
                        current_admin: dict = Depends(get_current_admin), db: Session = Depends(get_db)):
    try:
        return edit_referral_record(referral_id, **payload.model_dump(), admin_user_id=uuid.UUID(current_admin["id"]), db=db)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/branches", status_code=status.HTTP_201_CREATED)
def create_admin_branch(
    payload: AdminBranchCreateSchema,
    current_admin: dict = Depends(get_current_admin), db: Session = Depends(get_db),
):
    try:
        return create_branch(payload.code, payload.name, payload.city, db, admin_user_id=uuid.UUID(current_admin["id"]))
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.patch("/referrals/{referral_id}/branch")
def assign_admin_referral_branch(
    referral_id: uuid.UUID, payload: AdminReferralBranchSchema,
    current_admin: dict = Depends(get_current_admin), db: Session = Depends(get_db),
):
    try:
        result = assign_referral_branch(referral_id, payload.branch_id, db, admin_user_id=uuid.UUID(current_admin["id"]))
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Referral not found.")
    return result


@router.get("/reports/branches")
def get_branch_financials_endpoint(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    agent_id: uuid.UUID | None = Query(default=None),
    treatment: SingleLineText | None = Query(default=None, max_length=120),
    db: Session = Depends(get_db),
):
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=422, detail="start_date must be before or equal to end_date")
    return list_branch_financials(db, start_date, end_date, agent_id, treatment)


@router.get("/commissions/pending")
def get_pending_commissions_endpoint(
    db: Session = Depends(get_db),
):
    return list_pending_commissions(db)


@router.post("/commissions/{commission_id}/approve")
def approve_commission_endpoint(
    commission_id: uuid.UUID,
    current_admin: dict = Depends(get_current_admin),
    db: Session = Depends(get_db),
    payload: AdminCommissionApprovalSchema | None = None,
):
    try:
        return approve_commission(
            commission_id=commission_id,
            admin_user_id=uuid.UUID(current_admin["id"]),
            db=db,
            expected_amount_minor_units=payload.expected_amount_minor_units if payload else None,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc


@router.post("/commissions/approve-batch")
def approve_commission_batch_endpoint(
    payload: AdminCommissionBatchApprovalSchema,
    current_admin: dict = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """Approve the commissions the administrator reviewed, and nothing else."""
    try:
        return approve_reviewed_commissions(
            [(item.commission_id, item.expected_amount_minor_units) for item in payload.commissions],
            admin_user_id=uuid.UUID(current_admin["id"]),
            db=db,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Commission approvals are temporarily unavailable. Refresh the queue before retrying.",
        ) from exc


@router.get("/patients/search")
def search_patients_endpoint(
    query: SingleLineText = Query(default="", max_length=100),
    db: Session = Depends(get_db),
):
    try:
        return search_patients(query, db)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.get("/patients/treatments")
def get_patient_treatments_endpoint(
    patient_id: uuid.UUID | None = Query(default=None),
    referral_id: uuid.UUID | None = Query(default=None),
    db: Session = Depends(get_db),
):
    if (patient_id is None) == (referral_id is None):
        raise HTTPException(status_code=422, detail="Select one patient wallet or referral.")
    try:
        return list_patient_treatments(db, patient_id=patient_id, referral_id=referral_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/patients/{patient_id}/points")
def grant_patient_points_endpoint(
    patient_id: uuid.UUID,
    payload: AdminPointsGrantSchema,
    current_admin: dict = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    try:
        return grant_patient_points(
            patient_id=patient_id,
            points=payload.points,
            reason=payload.reason,
            admin_user_id=uuid.UUID(current_admin["id"]),
            db=db,
            request_id=payload.request_id,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except PointsGrantConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND
            if "not found" in str(exc).lower()
            else status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.get("/patients/{patient_id}/redemptions")
def list_patient_redemptions_endpoint(patient_id: uuid.UUID, db: Session = Depends(get_db)):
    try:
        return list_patient_redemptions(patient_id, db)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/patients/{patient_id}/redemptions")
def redeem_patient_points_endpoint(
    patient_id: uuid.UUID,
    payload: AdminPatientRedemptionSchema,
    current_admin: dict = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    try:
        return redeem_patient_points(
            patient_id, payload.points, int(payload.bill_amount_rupees * 100), payload.bill_reference,
            payload.request_id, uuid.UUID(current_admin["id"]), db,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except RedemptionConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="This redemption overlaps another request. Refresh and try again.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.post("/patients/{patient_id}/redemptions/{redemption_id}/reverse")
def reverse_patient_redemption_endpoint(
    patient_id: uuid.UUID,
    redemption_id: uuid.UUID,
    payload: AdminRedemptionReversalSchema,
    current_admin: dict = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    try:
        return reverse_patient_redemption(patient_id, redemption_id, payload.reason, uuid.UUID(current_admin["id"]), db)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except RedemptionConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                            detail="This redemption changed while you were reviewing it. Refresh and try again.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.post("/referrals/{referral_id}/treatment", response_model=AdminReferralTreatmentResponseSchema)
def record_referral_treatment_endpoint(
    referral_id: uuid.UUID,
    payload: AdminReferralTreatmentSchema,
    current_admin: dict = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    try:
        return record_referral_treatment(
            referral_id, payload.amount_rupees, payload.patient_coins, payload.request_id,
            uuid.UUID(current_admin["id"]), db,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ReferralTreatmentConflict as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.patch("/referrals/{referral_id}/treatment/{payment_id}", response_model=AdminReferralTreatmentResponseSchema)
def correct_referral_treatment_endpoint(
    referral_id: uuid.UUID, payment_id: uuid.UUID, payload: AdminReferralTreatmentEditSchema,
    current_admin: dict = Depends(get_current_admin), db: Session = Depends(get_db),
):
    try:
        return correct_referral_treatment(referral_id, payment_id, **payload.model_dump(),
                                          admin_user_id=uuid.UUID(current_admin["id"]), db=db)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ReferralTreatmentConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
