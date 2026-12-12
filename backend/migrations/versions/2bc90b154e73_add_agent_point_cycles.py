"""Record agent point cycle resets without changing wallet balances."""

import sqlalchemy as sa
from alembic import op

revision = "2bc90b154e73"
down_revision = "dc12bf6a58f2"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "agent_point_resets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("agent_id", sa.Uuid(), sa.ForeignKey("agents.id"), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("baseline_hundredths", sa.BigInteger(), nullable=False),
        sa.Column("before_hundredths", sa.BigInteger(), nullable=False),
        sa.Column("after_hundredths", sa.BigInteger(), nullable=False),
        sa.Column("completed_cycles", sa.Integer(), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column("request_id", sa.Uuid(), unique=True),
        sa.Column("reason", sa.String(255)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("agent_id", "sequence", name="uq_agent_point_reset_sequence"),
        sa.CheckConstraint("sequence > 0 AND baseline_hundredths >= 0 AND before_hundredths > after_hundredths AND after_hundredths >= 0",
                           name="ck_agent_point_reset_amounts"),
        sa.CheckConstraint(
            "(kind = 'automatic' AND completed_cycles > 0 AND actor_user_id IS NULL AND request_id IS NULL AND reason IS NULL) OR "
            "(kind = 'admin' AND completed_cycles = 0 AND after_hundredths = 0 AND actor_user_id IS NOT NULL AND request_id IS NOT NULL AND reason IS NOT NULL)",
            name="ck_agent_point_reset_source",
        ),
    )
    op.execute(sa.text("""
        WITH approved_treatments AS (
            SELECT DISTINCT c.agent_id, p.id, p.amount_minor_units AS amount
            FROM commission_ledger c JOIN payments p ON p.id = c.payment_id
            WHERE c.status IN ('approved', 'paid') AND c.reversal_of_id IS NULL
                AND p.status = 'verified' AND p.currency = 'INR' AND p.amount_minor_units > 0
                AND coalesce(c.referral_id, p.referral_id) IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM agent_treatment_reviews r WHERE r.id = p.id)
        ), point_totals AS (
            SELECT agent_id, sum(amount) AS total FROM (
                SELECT agent_id, amount FROM approved_treatments
                UNION ALL
                SELECT agent_id, amount_hundredths AS amount FROM agent_reward_credits WHERE reversed_at IS NULL
            ) AS earnings
            GROUP BY agent_id
        )
        INSERT INTO agent_point_resets
            (id, agent_id, sequence, kind, baseline_hundredths, before_hundredths, after_hundredths, completed_cycles)
        SELECT gen_random_uuid(), agent_id, 1, 'automatic', (total - mod(total, 10000000))::bigint,
               total::bigint, mod(total, 10000000)::bigint, floor(total / 10000000)::integer
        FROM point_totals WHERE total >= 10000000
    """))


def downgrade():
    op.drop_table("agent_point_resets")
