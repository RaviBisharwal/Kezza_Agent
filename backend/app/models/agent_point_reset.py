from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Integer, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base


class AgentPointReset(Base):
    __tablename__ = "agent_point_resets"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    agent_id: Mapped[UUID] = mapped_column(ForeignKey("agents.id"))
    sequence: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(12))
    baseline_hundredths: Mapped[int] = mapped_column(BigInteger)
    before_hundredths: Mapped[int] = mapped_column(BigInteger)
    after_hundredths: Mapped[int] = mapped_column(BigInteger)
    completed_cycles: Mapped[int] = mapped_column(Integer)
    actor_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[UUID | None] = mapped_column(unique=True)
    reason: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("agent_id", "sequence", name="uq_agent_point_reset_sequence"),
        CheckConstraint("sequence > 0 AND baseline_hundredths >= 0 AND before_hundredths > after_hundredths AND after_hundredths >= 0",
                        name="ck_agent_point_reset_amounts"),
        CheckConstraint(
            "(kind = 'automatic' AND completed_cycles > 0 AND actor_user_id IS NULL AND request_id IS NULL AND reason IS NULL) OR "
            "(kind = 'admin' AND completed_cycles >= 0 AND after_hundredths = 0 AND actor_user_id IS NOT NULL AND request_id IS NOT NULL AND reason IS NOT NULL)",
            name="ck_agent_point_reset_source",
        ),
    )
