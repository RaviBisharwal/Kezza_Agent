"""Update the base commission tier from 1% to 10% and retire lower recruitment tiers.

Existing commission ledger rows are left intact so previously recorded and
approved payouts keep their original figures. New treatments default to 10%.
"""

from uuid import UUID

import sqlalchemy as sa
from alembic import op

revision = "c4f8a91d2e30"
down_revision = "7c8904ca0bb2"
branch_labels = None
depends_on = None

BASE_TIER_ID = UUID("b7c1d4f2-a6e9-4a10-8000-000000000001")
GROWTH_TIER_ID = UUID("b7c1d4f2-a6e9-4a10-8000-000000000002")
NETWORK_TIER_ID = UUID("b7c1d4f2-a6e9-4a10-8000-000000000003")


def upgrade() -> None:
    op.execute(sa.text("""
        UPDATE commission_tiers
        SET name = 'Base (10%)',
            commission_percent = 10,
            is_active = true
        WHERE min_eligible_direct_agents = 0
          AND commission_percent < 10
    """))
    op.execute(sa.text("""
        INSERT INTO commission_tiers (id, name, min_eligible_direct_agents, commission_percent, is_active)
        SELECT :id, 'Base (10%)', 0, 10, true
        WHERE NOT EXISTS (SELECT 1 FROM commission_tiers WHERE min_eligible_direct_agents = 0)
    """).bindparams(sa.bindparam("id", BASE_TIER_ID, type_=sa.Uuid())))
    op.execute(sa.text("""
        UPDATE commission_tiers
        SET is_active = false
        WHERE min_eligible_direct_agents > 0
          AND commission_percent < 10
          AND is_active = true
    """))


def downgrade() -> None:
    op.execute(sa.text("""
        UPDATE commission_tiers
        SET name = 'Base (1%)',
            commission_percent = 1
        WHERE min_eligible_direct_agents = 0
          AND name = 'Base (10%)'
    """))
    for tier_id in (GROWTH_TIER_ID, NETWORK_TIER_ID):
        op.execute(sa.text("""
            UPDATE commission_tiers
            SET is_active = true
            WHERE id = :id
        """).bindparams(sa.bindparam("id", tier_id, type_=sa.Uuid())))
