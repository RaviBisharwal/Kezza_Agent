"""Store administrator lockout and MFA state and widen OTP digests."""

import sqlalchemy as sa
from alembic import op

revision = "8a4b67d12fc9"
down_revision = "6c3df9fc8a21"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("admin_failed_attempts", sa.Integer(), server_default="0", nullable=False))
    op.add_column("users", sa.Column("admin_failed_since", sa.DateTime(timezone=True)))
    op.add_column("users", sa.Column("admin_locked_until", sa.DateTime(timezone=True)))
    op.add_column("users", sa.Column("admin_totp_secret", sa.String(128)))
    op.add_column("users", sa.Column("admin_totp_last_step", sa.BigInteger()))
    op.alter_column("otp_requests", "otp_code", existing_type=sa.String(10), type_=sa.String(43))
    op.drop_index("ix_otp_phone_code", table_name="otp_requests")
    op.create_index("ix_otp_phone_created_at", "otp_requests", ["phone_e164", "created_at"])


def downgrade() -> None:
    # Widened digests cannot be represented by the old verifier.
    op.execute("DELETE FROM otp_requests WHERE length(otp_code) > 10")
    op.drop_index("ix_otp_phone_created_at", table_name="otp_requests")
    op.create_index("ix_otp_phone_code", "otp_requests", ["phone_e164", "otp_code"])
    op.alter_column("otp_requests", "otp_code", existing_type=sa.String(43), type_=sa.String(10))
    op.drop_column("users", "admin_totp_last_step")
    op.drop_column("users", "admin_totp_secret")
    op.drop_column("users", "admin_locked_until")
    op.drop_column("users", "admin_failed_since")
    op.drop_column("users", "admin_failed_attempts")
