"""Record committed application mutations and referral follow-up consent."""

import sqlalchemy as sa
from alembic import op

revision = "a5f73d1984bc"
down_revision = "8a4b67d12fc9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("referrals", sa.Column("follow_up_consented_at", sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        "domain_audit_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("action", sa.String(60), nullable=False),
        sa.Column("actor_kind", sa.String(24), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column("entity_kind", sa.String(32), nullable=False),
        sa.Column("entity_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "(actor_kind IN ('admin', 'agent') AND actor_user_id IS NOT NULL) OR "
            "(actor_kind IN ('payment_integration', 'operator') AND actor_user_id IS NULL)",
            name="ck_domain_audit_actor",
        ),
    )
    op.create_index("ix_domain_audit_created_at", "domain_audit_events", ["created_at"])
    op.create_index("ix_domain_audit_entity", "domain_audit_events", ["entity_kind", "entity_id"])


def downgrade() -> None:
    op.drop_index("ix_domain_audit_entity", table_name="domain_audit_events")
    op.drop_index("ix_domain_audit_created_at", table_name="domain_audit_events")
    op.drop_table("domain_audit_events")
    op.drop_column("referrals", "follow_up_consented_at")
