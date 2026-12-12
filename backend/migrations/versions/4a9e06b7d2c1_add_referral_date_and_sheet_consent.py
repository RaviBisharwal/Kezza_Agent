"""Store the referral date and explicit Google Sheets export consent."""

from alembic import op
import sqlalchemy as sa


revision = "4a9e06b7d2c1"
down_revision = "e7a1b2c3d4e5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("referrals", sa.Column("referral_date", sa.Date(), nullable=True))
    op.execute("UPDATE referrals SET referral_date = (created_at AT TIME ZONE 'Asia/Kolkata')::date")
    op.alter_column("referrals", "referral_date", existing_type=sa.Date(), nullable=False)
    op.add_column("referrals", sa.Column("sheet_export_consented_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("referrals", "sheet_export_consented_at")
    op.drop_column("referrals", "referral_date")
