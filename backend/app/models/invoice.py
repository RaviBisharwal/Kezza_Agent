from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, String, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base

INVOICE_TREATMENT_PREFIX = "kezza-invoice:"


class Invoice(Base):
    __tablename__ = "invoices"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    request_id: Mapped[UUID] = mapped_column(Uuid, unique=True)
    patient_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("patients.id"), index=True)
    branch_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("branches.id"), index=True)
    treatment_name: Mapped[str] = mapped_column(String(150))
    total_minor_units: Mapped[int] = mapped_column(Integer)
    collected_minor_units: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    status: Mapped[str] = mapped_column(String(24))
    created_by_user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id"))
    payment_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("payments.id"), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        CheckConstraint("total_minor_units > 0", name="ck_invoice_total"),
        CheckConstraint(
            "((status IN ('draft', 'pending_payment', 'cancelled') AND collected_minor_units = 0) OR "
            "(status = 'partially_paid' AND collected_minor_units > 0 AND collected_minor_units < total_minor_units)) "
            "AND payment_id IS NULL OR "
            "(status = 'paid' AND collected_minor_units = total_minor_units AND payment_id IS NOT NULL)",
            name="ck_invoice_payment_state",
        ),
    )


class InvoiceCollection(Base):
    __tablename__ = "invoice_collections"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    invoice_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("invoices.id"), index=True)
    payment_reference: Mapped[str] = mapped_column(String(100), unique=True)
    amount_minor_units: Mapped[int] = mapped_column(Integer)
    verified_by_user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (CheckConstraint("amount_minor_units > 0", name="ck_invoice_collection_amount"),)
