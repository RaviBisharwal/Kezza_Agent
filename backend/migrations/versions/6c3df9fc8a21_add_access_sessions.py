"""Store revocable API sessions."""

import sqlalchemy as sa
from alembic import op

revision = "6c3df9fc8a21"
down_revision = "3b8e5c1d7a94"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "access_sessions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_access_sessions_user_id", "access_sessions", ["user_id"])
    op.create_index("ix_access_sessions_expires_at", "access_sessions", ["expires_at"])


def downgrade() -> None:
    op.drop_table("access_sessions")
