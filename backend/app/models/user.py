import uuid
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, CheckConstraint, DateTime, Integer, String, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.base import Base

# Accounts that may own a patient wallet: patients, and referral partners who are also patients.
WALLET_ROLES = ("patient", "agent")

# Replaces the mobile number of a deleted account, followed by 12 characters of its ID.
DELETED_PHONE_PREFIX = "Deleted "


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    phone_e164: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        unique=True,
    )

    full_name: Mapped[str] = mapped_column(
        String(150),
        nullable=False,
    )

    email: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )

    password_hash: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )

    admin_failed_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    admin_failed_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    admin_locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    admin_totp_secret: Mapped[str | None] = mapped_column(String(128))
    admin_totp_last_step: Mapped[int | None] = mapped_column(BigInteger)

    role: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="patient",
        server_default=text("'patient'"),
    )

    is_super_admin: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))

    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        server_default=text("true"),
    )

    created_at: Mapped[DateTime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "role IN ('patient', 'agent', 'admin')",
            name="ck_users_role",
        ),
    )
