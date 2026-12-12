"""Record Kezza Coins that patients use on clinic bills, with reversals.

Adds one new table. Existing tables and ledger rows are not changed.
"""

import sqlalchemy as sa
from alembic import op

revision = "7c8904ca0bb2"
down_revision = "2bc90b154e73"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "patient_redemptions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("patient_id", sa.Uuid(), sa.ForeignKey("patients.id"), nullable=False),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("points", sa.Integer(), nullable=False),
        sa.Column("credit_minor_units", sa.Integer(), nullable=False),
        sa.Column("bill_minor_units", sa.Integer(), nullable=False),
        sa.Column("bill_reference", sa.String(100)),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("ledger_entry_id", sa.Uuid(), sa.ForeignKey("points_ledger.id"), nullable=False, unique=True),
        sa.Column("reversal_entry_id", sa.Uuid(), sa.ForeignKey("points_ledger.id"), unique=True),
        sa.Column("created_by_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("reversed_by_user_id", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column("reversal_reason", sa.String(255)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("reversed_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("patient_id", "request_id", name="uq_patient_redemption_request"),
        sa.CheckConstraint(
            "points > 0 AND credit_minor_units > 0 AND bill_minor_units >= credit_minor_units",
            name="ck_patient_redemption_amounts",
        ),
        sa.CheckConstraint(
            "(status = 'redeemed' AND reversal_entry_id IS NULL AND reversed_by_user_id IS NULL "
            "AND reversal_reason IS NULL AND reversed_at IS NULL) OR "
            "(status = 'reversed' AND reversal_entry_id IS NOT NULL AND reversed_by_user_id IS NOT NULL "
            "AND reversal_reason IS NOT NULL AND reversed_at IS NOT NULL)",
            name="ck_patient_redemption_status",
        ),
    )
    op.create_index("ix_patient_redemptions_patient_id", "patient_redemptions", ["patient_id"])


def downgrade():
    op.drop_index("ix_patient_redemptions_patient_id", table_name="patient_redemptions")
    op.drop_table("patient_redemptions")
