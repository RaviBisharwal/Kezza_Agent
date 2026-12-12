from typing import Literal
from uuid import UUID

from sqlalchemy.orm import Session

from app.models.domain_audit_event import DomainAuditEvent


def record_domain_event(
    db: Session,
    action: str,
    entity_kind: str,
    entity_id: UUID,
    *,
    actor_kind: Literal["admin", "agent", "patient", "clinic_staff", "payment_integration", "operator"],
    actor_user_id: UUID | None = None,
) -> None:
    """Keep the audit insert and the business update in the caller's transaction."""
    db.add(DomainAuditEvent(
        action=action,
        entity_kind=entity_kind,
        entity_id=entity_id,
        actor_kind=actor_kind,
        actor_user_id=actor_user_id,
    ))
