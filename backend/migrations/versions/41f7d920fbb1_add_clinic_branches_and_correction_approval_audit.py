"""Enable the clinic locations and preserve superseded commission approvals."""

from uuid import UUID

import sqlalchemy as sa
from alembic import op

revision = "41f7d920fbb1"
down_revision = "15bc3e205b0f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("treatment_payment_corrections", sa.Column("previous_commission_status", sa.String(30), nullable=True))
    op.add_column("treatment_payment_corrections", sa.Column("previous_approved_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("treatment_payment_corrections", sa.Column("previous_approved_by_user_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_treatment_correction_previous_approver", "treatment_payment_corrections", "users",
        ["previous_approved_by_user_id"], ["id"],
    )

    # Reuse existing city locations and keep their IDs and branch codes.
    op.execute("""
        UPDATE branches SET name = initcap(trim(name)), city = initcap(trim(city)), is_active = true
        WHERE lower(trim(city)) IN ('ajmer', 'sikar', 'jaipur')
          AND lower(trim(name)) = lower(trim(city))
    """)
    for city, code, branch_id in (
        ("Ajmer", "AJM", UUID("41f7d920-fbb1-4000-8000-000000000001")),
        ("Sikar", "SIK", UUID("41f7d920-fbb1-4000-8000-000000000002")),
        ("Jaipur", "JPR", UUID("41f7d920-fbb1-4000-8000-000000000003")),
    ):
        op.execute(sa.text("""
            INSERT INTO branches (id, code, name, city, is_active)
            SELECT :id, CASE WHEN EXISTS (SELECT 1 FROM branches WHERE code = :code)
                             THEN :code || '-CLINIC' ELSE :code END, :city, :city, true
            WHERE NOT EXISTS (SELECT 1 FROM branches WHERE lower(trim(city)) = lower(:city) AND is_active)
        """).bindparams(sa.bindparam("id", branch_id, type_=sa.Uuid()), code=code, city=city))


def downgrade() -> None:
    # Clinic records can be referenced by referrals and payments after the upgrade.
    op.drop_constraint("fk_treatment_correction_previous_approver", "treatment_payment_corrections", type_="foreignkey")
    op.drop_column("treatment_payment_corrections", "previous_approved_by_user_id")
    op.drop_column("treatment_payment_corrections", "previous_approved_at")
    op.drop_column("treatment_payment_corrections", "previous_commission_status")
