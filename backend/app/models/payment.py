import uuid

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base

# PostgreSQL INTEGER capacity for stored minor units.
MAX_PAYMENT_MINOR_UNITS = 2_147_483_647


class Payment(Base):
    __tablename__ = "payments"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    patient_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("patients.id"),
        nullable=True,
    )

    referral_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("referrals.id", name="fk_payments_referral_id_referrals"),
        nullable=True,
    )

    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", name="fk_payments_recorded_by_user_id_users"),
        nullable=True,
    )

    # Only admin-recorded referral treatments carry an explicit wallet award.
    patient_coins: Mapped[int | None] = mapped_column(Integer, nullable=True)

    branch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("branches.id"),
        nullable=True,
    )

    treatment_name: Mapped[str] = mapped_column(
        String(150),
        nullable=False,
    )

    # Integer minor units: paise for INR, cents for historical ZAR payments.
    amount_minor_units: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
    )

    currency: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
        default="INR",
        server_default=text("'INR'"),
    )

    # 'pending', 'verified', 'refunded'
    status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="verified",
    )

    payment_reference: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
        unique=True,
    )

    verified_at: Mapped[DateTime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    refunded_at: Mapped[DateTime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    refund_reason: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )

    created_at: Mapped[DateTime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "(recorded_by_user_id IS NULL AND patient_coins IS NULL AND patient_id IS NOT NULL) OR "
            "(recorded_by_user_id IS NOT NULL AND referral_id IS NOT NULL "
            "AND patient_coins IS NOT NULL AND patient_coins BETWEEN 0 AND 1000000)",
            name="ck_payment_patient_or_admin_referral",
        ),
        Index("ix_payments_patient_id", "patient_id"),
        Index("ix_payments_reference", "payment_reference"),
        Index("ix_payments_referral_id", "referral_id"),
        Index(
            "uq_verified_manual_payment_per_referral", "referral_id", unique=True,
            postgresql_where=text("recorded_by_user_id IS NOT NULL AND status = 'verified'"),
            sqlite_where=text("recorded_by_user_id IS NOT NULL AND status = 'verified'"),
        ),
    )
