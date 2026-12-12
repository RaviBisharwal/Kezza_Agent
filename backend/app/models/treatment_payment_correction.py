from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, ForeignKey, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base


class TreatmentPaymentCorrection(Base):
    __tablename__ = "treatment_payment_corrections"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    payment_id: Mapped[UUID] = mapped_column(ForeignKey("payments.id"), index=True)
    admin_user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    previous_amount_minor_units: Mapped[int] = mapped_column(Integer)
    amount_minor_units: Mapped[int] = mapped_column(Integer)
    previous_commission_minor_units: Mapped[int] = mapped_column(Integer)
    commission_minor_units: Mapped[int] = mapped_column(Integer)
    previous_commission_status: Mapped[str | None] = mapped_column(String(30), nullable=True)
    previous_approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    previous_approved_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", name="fk_treatment_correction_previous_approver"), nullable=True,
    )
    reason: Mapped[str] = mapped_column(String(220))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
