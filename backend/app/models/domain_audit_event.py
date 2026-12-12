from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base


class DomainAuditEvent(Base):
    """Append-only application audit record for one committed business action."""

    __tablename__ = "domain_audit_events"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    actor_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    actor_user_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("users.id"))
    entity_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    entity_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "(actor_kind IN ('admin', 'agent', 'patient', 'clinic_staff') AND actor_user_id IS NOT NULL) OR "
            "(actor_kind IN ('payment_integration', 'operator') AND actor_user_id IS NULL)",
            name="ck_domain_audit_actor",
        ),
        Index("ix_domain_audit_created_at", "created_at"),
        Index("ix_domain_audit_entity", "entity_kind", "entity_id"),
    )
