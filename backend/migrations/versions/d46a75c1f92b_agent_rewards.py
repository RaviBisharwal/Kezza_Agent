"""Agent rewards, expiring credit lots, auditable claims and settlements."""
from alembic import op
import sqlalchemy as sa

revision = "d46a75c1f92b"
down_revision = "5d2fa0449d62"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("is_super_admin", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.create_table('agent_treatment_reviews',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('agent_id', sa.Uuid(), nullable=False),
        sa.Column('referral_id', sa.Uuid(), nullable=False),
        sa.Column('status', sa.String(length=20), nullable=False),
        sa.Column('approved_amount_minor_units', sa.Integer(), nullable=True),
        sa.Column('reason', sa.String(length=255), nullable=True),
        sa.Column('reviewed_by_user_id', sa.Uuid(), nullable=True),
        sa.Column('reviewed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("status IN ('pending', 'approved', 'rejected', 'refunded')", name='ck_agent_review_status'),
        sa.CheckConstraint('approved_amount_minor_units IS NULL OR approved_amount_minor_units > 0', name='ck_agent_review_amount'),
        sa.ForeignKeyConstraint(['agent_id'], ['agents.id'], ),
        sa.ForeignKeyConstraint(['id'], ['payments.id'], ),
        sa.ForeignKeyConstraint(['referral_id'], ['referrals.id'], ),
        sa.ForeignKeyConstraint(['reviewed_by_user_id'], ['users.id'], ),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_agent_review_queue', 'agent_treatment_reviews', ['status', 'created_at'], unique=False)
    op.create_index(op.f('ix_agent_treatment_reviews_agent_id'), 'agent_treatment_reviews', ['agent_id'], unique=False)
    op.create_table('agent_reward_credits',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('agent_id', sa.Uuid(), nullable=False),
        sa.Column('kind', sa.String(length=12), nullable=False),
        sa.Column('amount_hundredths', sa.BigInteger(), nullable=False),
        sa.Column('referral_id', sa.Uuid(), nullable=True),
        sa.Column('review_id', sa.Uuid(), nullable=True),
        sa.Column('granted_by_user_id', sa.Uuid(), nullable=True),
        sa.Column('request_id', sa.Uuid(), nullable=True),
        sa.Column('reason', sa.String(length=255), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('reversed_at', sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("(kind = 'referral' AND referral_id IS NOT NULL AND review_id IS NULL AND request_id IS NULL) OR (kind = 'treatment' AND review_id IS NOT NULL AND referral_id IS NULL AND request_id IS NULL) OR (kind = 'manual' AND granted_by_user_id IS NOT NULL AND request_id IS NOT NULL AND reason IS NOT NULL AND referral_id IS NULL AND review_id IS NULL)", name='ck_agent_credit_source'),
        sa.CheckConstraint('amount_hundredths > 0 AND expires_at > created_at', name='ck_agent_credit_amount_expiry'),
        sa.ForeignKeyConstraint(['agent_id'], ['agents.id'], ),
        sa.ForeignKeyConstraint(['granted_by_user_id'], ['users.id'], ),
        sa.ForeignKeyConstraint(['referral_id'], ['referrals.id'], ),
        sa.ForeignKeyConstraint(['review_id'], ['agent_treatment_reviews.id'], ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('agent_id', 'request_id', name='uq_agent_reward_grant_request'),
        sa.UniqueConstraint('referral_id'),
        sa.UniqueConstraint('review_id')
    )
    op.create_index(op.f('ix_agent_reward_credits_agent_id'), 'agent_reward_credits', ['agent_id'], unique=False)
    op.create_table('agent_reward_claims',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('agent_id', sa.Uuid(), nullable=False),
        sa.Column('request_id', sa.Uuid(), nullable=False),
        sa.Column('consumed_coin_hundredths', sa.BigInteger(), nullable=False),
        sa.Column('cash_minor_units', sa.Integer(), nullable=False),
        sa.Column('treatment_credit_minor_units', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(length=30), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("status IN ('claimed', 'settled', 'reconciliation_required')", name='ck_agent_claim_status'),
        sa.CheckConstraint('consumed_coin_hundredths > 0 AND cash_minor_units > 0 AND treatment_credit_minor_units > 0', name='ck_agent_claim_amount'),
        sa.ForeignKeyConstraint(['agent_id'], ['agents.id'], ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('agent_id', 'request_id', name='uq_agent_reward_claim_request')
    )
    op.create_index(op.f('ix_agent_reward_claims_agent_id'), 'agent_reward_claims', ['agent_id'], unique=False)
    op.create_table('agent_reward_allocations',
        sa.Column('claim_id', sa.Uuid(), nullable=False),
        sa.Column('credit_id', sa.Uuid(), nullable=False),
        sa.Column('amount_hundredths', sa.BigInteger(), nullable=False),
        sa.CheckConstraint('amount_hundredths > 0', name='ck_agent_allocation_amount'),
        sa.ForeignKeyConstraint(['claim_id'], ['agent_reward_claims.id'], ),
        sa.ForeignKeyConstraint(['credit_id'], ['agent_reward_credits.id'], ),
        sa.PrimaryKeyConstraint('claim_id', 'credit_id')
    )
    op.create_index(op.f('ix_agent_reward_allocations_credit_id'), 'agent_reward_allocations', ['credit_id'], unique=False)
    op.create_table('agent_reward_settlements',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('claim_id', sa.Uuid(), nullable=False),
        sa.Column('admin_user_id', sa.Uuid(), nullable=False),
        sa.Column('request_id', sa.Uuid(), nullable=False),
        sa.Column('kind', sa.String(length=12), nullable=False),
        sa.Column('amount_minor_units', sa.Integer(), nullable=False),
        sa.Column('reference', sa.String(length=100), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('cash', 'treatment') AND amount_minor_units > 0", name='ck_agent_settlement_amount'),
        sa.ForeignKeyConstraint(['admin_user_id'], ['users.id'], ),
        sa.ForeignKeyConstraint(['claim_id'], ['agent_reward_claims.id'], ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('kind', 'reference', name='uq_agent_settlement_reference'),
        sa.UniqueConstraint('request_id')
    )
    op.create_index(op.f('ix_agent_reward_settlements_claim_id'), 'agent_reward_settlements', ['claim_id'], unique=False)


def downgrade() -> None:
    op.drop_table("agent_reward_settlements")
    op.drop_table("agent_reward_allocations")
    op.drop_table("agent_reward_claims")
    op.drop_table("agent_reward_credits")
    op.drop_table("agent_treatment_reviews")
    op.drop_column("users", "is_super_admin")
