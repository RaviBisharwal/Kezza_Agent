"""Cancel unissued patient rewards on verified referral treatments."""

from alembic import op


revision = "807ac842f51b"
down_revision = "f1a2c3d4e5f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        UPDATE payments SET patient_coins = 0
        WHERE patient_id IS NULL AND recorded_by_user_id IS NOT NULL
          AND status = 'verified' AND patient_coins > 0
    """)


def downgrade() -> None:
    # Canceled unissued awards cannot be restored without a new authorization.
    pass
