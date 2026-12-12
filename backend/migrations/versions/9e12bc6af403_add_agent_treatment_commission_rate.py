"""Allow a configured treatment commission rate for an individual agent."""

import sqlalchemy as sa
from alembic import op

revision = "9e12bc6af403"
down_revision = "807ac842f51b"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("agents", sa.Column("treatment_commission_percent", sa.Numeric(12, 8), nullable=True))
    op.create_check_constraint(
        "ck_agent_treatment_commission_percent", "agents",
        "treatment_commission_percent > 0 AND treatment_commission_percent <= 10",
    )


def downgrade() -> None:
    op.drop_constraint("ck_agent_treatment_commission_percent", "agents", type_="check")
    op.drop_column("agents", "treatment_commission_percent")
