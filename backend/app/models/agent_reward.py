import uuid
from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base


class AgentTreatmentReview(Base):
    __tablename__ = "agent_treatment_reviews"

    # Each new attributed payment has at most one review.
    id: Mapped[uuid.UUID] = mapped_column(ForeignKey("payments.id"), primary_key=True)
    agent_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agents.id"), index=True)
    referral_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("referrals.id"))
    status: Mapped[str] = mapped_column(String(20), default="pending")
    approved_amount_minor_units: Mapped[int | None] = mapped_column(Integer)
    reason: Mapped[str | None] = mapped_column(String(255))
    reviewed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint("status IN ('pending', 'approved', 'rejected', 'refunded')", name="ck_agent_review_status"),
        CheckConstraint("approved_amount_minor_units IS NULL OR approved_amount_minor_units > 0", name="ck_agent_review_amount"),
        Index("ix_agent_review_queue", "status", "created_at"),
    )


class AgentRewardCredit(Base):
    __tablename__ = "agent_reward_credits"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agents.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    amount_hundredths: Mapped[int] = mapped_column(BigInteger)
    referral_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("referrals.id"), unique=True)
    review_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("agent_treatment_reviews.id"), unique=True)
    granted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[uuid.UUID | None]
    reason: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("agent_id", "request_id", name="uq_agent_reward_grant_request"),
        CheckConstraint("amount_hundredths > 0 AND expires_at > created_at", name="ck_agent_credit_amount_expiry"),
        CheckConstraint(
            "(kind = 'referral' AND referral_id IS NOT NULL AND review_id IS NULL AND request_id IS NULL) OR "
            "(kind = 'treatment' AND review_id IS NOT NULL AND referral_id IS NULL AND request_id IS NULL) OR "
            "(kind = 'manual' AND granted_by_user_id IS NOT NULL AND request_id IS NOT NULL AND reason IS NOT NULL "
            "AND referral_id IS NULL AND review_id IS NULL)", name="ck_agent_credit_source"),
    )


class AgentRewardClaim(Base):
    __tablename__ = "agent_reward_claims"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agents.id"), index=True)
    request_id: Mapped[uuid.UUID]
    consumed_coin_hundredths: Mapped[int] = mapped_column(BigInteger)
    cash_minor_units: Mapped[int] = mapped_column(Integer)
    treatment_credit_minor_units: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(30), default="claimed")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("agent_id", "request_id", name="uq_agent_reward_claim_request"),
        CheckConstraint("status IN ('claimed', 'settled', 'reconciliation_required')", name="ck_agent_claim_status"),
        CheckConstraint("consumed_coin_hundredths > 0 AND cash_minor_units > 0 AND treatment_credit_minor_units > 0", name="ck_agent_claim_amount"),
    )


class AgentRewardAllocation(Base):
    __tablename__ = "agent_reward_allocations"

    claim_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agent_reward_claims.id"), primary_key=True)
    credit_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agent_reward_credits.id"), primary_key=True, index=True)
    amount_hundredths: Mapped[int] = mapped_column(BigInteger)
    __table_args__ = (CheckConstraint("amount_hundredths > 0", name="ck_agent_allocation_amount"),)


class AgentRewardSettlement(Base):
    __tablename__ = "agent_reward_settlements"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    claim_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("agent_reward_claims.id"), index=True)
    admin_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[uuid.UUID] = mapped_column(unique=True)
    kind: Mapped[str] = mapped_column(String(12))
    amount_minor_units: Mapped[int] = mapped_column(Integer)
    reference: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("kind", "reference", name="uq_agent_settlement_reference"),
        CheckConstraint("kind IN ('cash', 'treatment') AND amount_minor_units > 0", name="ck_agent_settlement_amount"),
    )
