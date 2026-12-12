from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base


class PatientRedemption(Base):
    """Kezza Coins a patient used on a clinic bill, recorded by an admin at billing.

    The coins leave the wallet through a 'redemption' entry in points_ledger. A reversal
    returns them with a 'redemption_reversal' entry and keeps this row as the audit trail.
    The business rules (minimum coins, share of a bill) live in the service, so they can
    change without a migration; the checks here only keep each row consistent.
    """

    __tablename__ = "patient_redemptions"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    patient_id: Mapped[UUID] = mapped_column(ForeignKey("patients.id"), index=True)
    request_id: Mapped[UUID]
    points: Mapped[int] = mapped_column(Integer)
    credit_minor_units: Mapped[int] = mapped_column(Integer)
    bill_minor_units: Mapped[int] = mapped_column(Integer)
    bill_reference: Mapped[str | None] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(12))
    ledger_entry_id: Mapped[UUID] = mapped_column(ForeignKey("points_ledger.id"), unique=True)
    reversal_entry_id: Mapped[UUID | None] = mapped_column(ForeignKey("points_ledger.id"), unique=True)
    created_by_user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    reversed_by_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    reversal_reason: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("patient_id", "request_id", name="uq_patient_redemption_request"),
        CheckConstraint(
            "points > 0 AND credit_minor_units > 0 AND bill_minor_units >= credit_minor_units",
            name="ck_patient_redemption_amounts",
        ),
        CheckConstraint(
            "(status = 'redeemed' AND reversal_entry_id IS NULL AND reversed_by_user_id IS NULL "
            "AND reversal_reason IS NULL AND reversed_at IS NULL) OR "
            "(status = 'reversed' AND reversal_entry_id IS NOT NULL AND reversed_by_user_id IS NOT NULL "
            "AND reversal_reason IS NOT NULL AND reversed_at IS NOT NULL)",
            name="ck_patient_redemption_status",
        ),
    )
