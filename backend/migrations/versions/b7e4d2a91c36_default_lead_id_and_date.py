"""Fill in a lead's ID and referral date in the database, so leads can be added with a database tool."""

import sqlalchemy as sa
from alembic import op

revision = "b7e4d2a91c36"
down_revision = "d9a3e71b4c20"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("referrals", "id", server_default=sa.text("gen_random_uuid()"))
    op.alter_column("referrals", "referral_date", server_default=sa.text("(now() AT TIME ZONE 'Asia/Kolkata')::date"))


def downgrade() -> None:
    op.alter_column("referrals", "referral_date", server_default=None)
    op.alter_column("referrals", "id", server_default=None)
