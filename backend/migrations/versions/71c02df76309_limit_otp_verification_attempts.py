"""Count wrong verification codes per OTP challenge so guessing can be limited."""

import sqlalchemy as sa
from alembic import op

revision = "71c02df76309"
down_revision = "41f7d920fbb1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing challenges start at zero; the server default fills current rows.
    op.add_column(
        "otp_requests",
        sa.Column("failed_attempts", sa.Integer(), server_default=sa.text("0"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("otp_requests", "failed_attempts")
