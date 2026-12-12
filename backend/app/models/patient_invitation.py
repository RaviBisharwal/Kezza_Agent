import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base


class PatientInvitation(Base):
    __tablename__ = "patient_invitations"

    patient_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("patients.id", ondelete="CASCADE"), primary_key=True)
    code: Mapped[uuid.UUID] = mapped_column(Uuid, unique=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PatientInvitationSignup(Base):
    __tablename__ = "patient_invitation_signups"

    patient_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("patients.id", ondelete="CASCADE"), primary_key=True)
    inviter_patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("patient_invitations.patient_id", ondelete="CASCADE"), index=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("patient_id <> inviter_patient_id", name="ck_patient_invitation_signup_distinct"),
    )
