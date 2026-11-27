"""Track the Google Sheets delivery state of referrals.

Revision ID: 5d2fa0449d62
Revises: 4a9e06b7d2c1
"""

from alembic import op
import sqlalchemy as sa

revision = "5d2fa0449d62"
down_revision = "4a9e06b7d2c1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "referral_sheet_exports",
        sa.Column("referral_id", sa.Uuid(), sa.ForeignKey("referrals.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("attempts", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("retry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("exported_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("referral_sheet_exports")
