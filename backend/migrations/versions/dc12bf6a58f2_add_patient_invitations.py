"""Keep nonfinancial patient invitations independent of partner referrals."""

import sqlalchemy as sa
from alembic import op

revision = "dc12bf6a58f2"
down_revision = "42d8f54cf916"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "patient_invitations",
        sa.Column("patient_id", sa.Uuid, sa.ForeignKey("patients.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("code", sa.Uuid, nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "patient_invitation_signups",
        sa.Column("patient_id", sa.Uuid, sa.ForeignKey("patients.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("inviter_patient_id", sa.Uuid, sa.ForeignKey("patient_invitations.patient_id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("patient_id <> inviter_patient_id", name="ck_patient_invitation_signup_distinct"),
    )
    op.create_index("ix_patient_invitation_signups_inviter_patient_id", "patient_invitation_signups", ["inviter_patient_id"])


def downgrade() -> None:
    op.drop_table("patient_invitation_signups")
    op.drop_table("patient_invitations")
