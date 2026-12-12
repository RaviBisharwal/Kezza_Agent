import uuid
from decimal import Decimal

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Numeric, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base


class Agent(Base):
    __tablename__ = "agents"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id"),
        nullable=False,
        unique=True,
    )

    agent_code: Mapped[str] = mapped_column(
        String(40),
        nullable=False,
        unique=True,
    )

    # The agent who recruited this agent
    sponsor_agent_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("agents.id"),
        nullable=True,
    )

    treatment_commission_percent: Mapped[Decimal | None] = mapped_column(Numeric(12, 8), nullable=True)

    status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        server_default="pending_verification",
    )

    created_at: Mapped[DateTime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "treatment_commission_percent > 0 AND treatment_commission_percent <= 10",
            name="ck_agent_treatment_commission_percent",
        ),
        CheckConstraint(
            "status IN "
            "('pending_verification', 'active', 'inactive', 'suspended')",
            name="ck_agents_status",
        ),
        Index("ix_agents_sponsor_agent_id", "sponsor_agent_id"),
    )
