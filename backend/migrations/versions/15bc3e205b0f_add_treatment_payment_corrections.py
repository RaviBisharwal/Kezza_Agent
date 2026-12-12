"""Keep an audit record of referral treatment payment corrections."""

import sqlalchemy as sa
from alembic import op

revision = "15bc3e205b0f"
down_revision = "9e12bc6af403"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "treatment_payment_corrections",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("payment_id", sa.Uuid(), sa.ForeignKey("payments.id"), nullable=False),
        sa.Column("admin_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("previous_amount_minor_units", sa.Integer(), nullable=False),
        sa.Column("amount_minor_units", sa.Integer(), nullable=False),
        sa.Column("previous_commission_minor_units", sa.Integer(), nullable=False),
        sa.Column("commission_minor_units", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(220), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_treatment_payment_corrections_payment_id", "treatment_payment_corrections", ["payment_id"])


def downgrade() -> None:
    op.drop_table("treatment_payment_corrections")
