from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import APP_PUBLIC_URL
from app.models.patient import Patient
from app.models.patient_invitation import PatientInvitation, PatientInvitationSignup
from app.models.user import User


def invitation_link(code: UUID) -> str:
    """Opens this app's invitation screen, like the partner link: in the phone's browser, or in the
    installed app (`scheme` in app.json) when no web address is configured."""
    app_address = f"{APP_PUBLIC_URL}/" if APP_PUBLIC_URL else "kezza-agent://"
    return f"{app_address}patient-invite?code={code}"


def invitation_summary(db: Session, patient_id: UUID) -> dict:
    invitation = db.get(PatientInvitation, patient_id)
    if invitation is None:
        return {"code": None, "link": None, "successful_signups": 0}
    verified_signups = db.scalar(
        select(func.count()).select_from(PatientInvitationSignup)
        .where(PatientInvitationSignup.inviter_patient_id == patient_id)
    )
    return {"code": invitation.code, "link": invitation_link(invitation.code), "successful_signups": verified_signups}


def create_patient_invitation(db: Session, patient_id: UUID) -> dict:
    db.execute(select(Patient.id).where(Patient.id == patient_id).with_for_update()).scalar_one()
    if db.get(PatientInvitation, patient_id) is None:
        db.add(PatientInvitation(patient_id=patient_id))
        db.flush()
    summary = invitation_summary(db, patient_id)
    db.commit()
    return summary


def resolve_patient_inviter(db: Session, code: UUID) -> UUID:
    inviter_id = db.scalar(
        select(PatientInvitation.patient_id)
        .join(Patient, Patient.id == PatientInvitation.patient_id)
        .join(User, User.id == Patient.user_id)
        .where(PatientInvitation.code == code, User.role == "patient", User.is_active.is_(True))
    )
    if inviter_id is None:
        raise ValueError("Patient invitation is unavailable")
    return inviter_id
