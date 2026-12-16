import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Index, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base


def today_ist() -> date:
    return datetime.now(ZoneInfo("Asia/Kolkata")).date()


class Referral(Base):
    __tablename__ = "referrals"

    # PostgreSQL also fills in `id` and `referral_date` (migration b7e4d2a91c36), so a lead can be
    # added with a database tool. SQLite, used by the tests, has no equivalent defaults.
    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    # Nullable because an agent can register a lead
    # before the patient creates an account.
    patient_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id"),
        nullable=True,
        unique=True,
    )

    patient_name: Mapped[str] = mapped_column(
        String(150),
        nullable=False,
    )

    patient_phone_e164: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
    )

    referring_agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("agents.id"),
        nullable=False,
    )

    preferred_branch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("branches.id"),
        nullable=True,
    )

    service_interest: Mapped[str | None] = mapped_column(
        String(120),
        nullable=True,
    )

    status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        server_default="registered",
    )

    referral_date: Mapped[date] = mapped_column(Date, nullable=False, default=today_ist)

    visit_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    follow_up_consented_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    sheet_export_consented_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[DateTime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    converted_at: Mapped[DateTime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    __table_args__ = (
        CheckConstraint(
            "status IN "
            "('registered', 'contacted', 'consultation_booked', "
            "'converted', 'not_converted', 'rejected')",
            name="ck_referrals_status",
        ),
        Index(
            "ix_referrals_agent_status",
            "referring_agent_id",
            "status",
        ),
    )
