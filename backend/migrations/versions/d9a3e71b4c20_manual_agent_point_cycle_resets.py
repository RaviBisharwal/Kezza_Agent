"""Allow admin point-cycle resets to record completed 1,00,000-point cycles."""

import sqlalchemy as sa
from alembic import op

revision = "d9a3e71b4c20"
down_revision = "c4f8a91d2e30"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_agent_point_reset_source", "agent_point_resets", type_="check")
    op.create_check_constraint(
        "ck_agent_point_reset_source",
        "agent_point_resets",
        "(kind = 'automatic' AND completed_cycles > 0 AND actor_user_id IS NULL AND request_id IS NULL AND reason IS NULL) OR "
        "(kind = 'admin' AND completed_cycles >= 0 AND after_hundredths = 0 AND actor_user_id IS NOT NULL AND request_id IS NOT NULL AND reason IS NOT NULL)",
    )


def downgrade() -> None:
    op.execute(sa.text("UPDATE agent_point_resets SET completed_cycles = 0 WHERE kind = 'admin' AND completed_cycles > 0"))
    op.drop_constraint("ck_agent_point_reset_source", "agent_point_resets", type_="check")
    op.create_check_constraint(
        "ck_agent_point_reset_source",
        "agent_point_resets",
        "(kind = 'automatic' AND completed_cycles > 0 AND actor_user_id IS NULL AND request_id IS NULL AND reason IS NULL) OR "
        "(kind = 'admin' AND completed_cycles = 0 AND after_hundredths = 0 AND actor_user_id IS NOT NULL AND request_id IS NOT NULL AND reason IS NOT NULL)",
    )
