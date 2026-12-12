"""Record admin treatments and attach their wallet coins after patient signup."""

from alembic import op
import sqlalchemy as sa

revision = "f1a2c3d4e5f6"
down_revision = "ef1b709a5c42"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("payments", sa.Column("referral_id", sa.Uuid(), nullable=True))
    op.add_column("payments", sa.Column("recorded_by_user_id", sa.Uuid(), nullable=True))
    op.add_column("payments", sa.Column("patient_coins", sa.Integer(), nullable=True))
    op.alter_column("payments", "patient_id", existing_type=sa.Uuid(), nullable=True)
    op.create_foreign_key("fk_payments_referral_id_referrals", "payments", "referrals", ["referral_id"], ["id"])
    op.create_foreign_key("fk_payments_recorded_by_user_id_users", "payments", "users", ["recorded_by_user_id"], ["id"])
    op.create_check_constraint(
        "ck_payment_patient_or_admin_referral", "payments",
        "(recorded_by_user_id IS NULL AND patient_coins IS NULL AND patient_id IS NOT NULL) OR "
        "(recorded_by_user_id IS NOT NULL AND referral_id IS NOT NULL "
        "AND patient_coins IS NOT NULL AND patient_coins BETWEEN 0 AND 1000000)",
    )
    op.create_index("ix_payments_referral_id", "payments", ["referral_id"])
    op.create_index(
        "uq_verified_manual_payment_per_referral", "payments", ["referral_id"], unique=True,
        postgresql_where=sa.text("recorded_by_user_id IS NOT NULL AND status = 'verified'"),
    )


def downgrade() -> None:
    # Require a separately planned rollback once admin treatments have been recorded.
    has_manual_payments = op.get_bind().scalar(sa.text(
        "SELECT EXISTS (SELECT 1 FROM payments WHERE recorded_by_user_id IS NOT NULL)"
    ))
    if has_manual_payments:
        raise RuntimeError("Cannot remove the audit and pending credits for recorded admin treatments.")
    op.drop_index("uq_verified_manual_payment_per_referral", table_name="payments")
    op.drop_index("ix_payments_referral_id", table_name="payments")
    op.drop_constraint("ck_payment_patient_or_admin_referral", "payments", type_="check")
    op.drop_constraint("fk_payments_recorded_by_user_id_users", "payments", type_="foreignkey")
    op.drop_constraint("fk_payments_referral_id_referrals", "payments", type_="foreignkey")
    op.alter_column("payments", "patient_id", existing_type=sa.Uuid(), nullable=False)
    op.drop_column("payments", "patient_coins")
    op.drop_column("payments", "recorded_by_user_id")
    op.drop_column("payments", "referral_id")
