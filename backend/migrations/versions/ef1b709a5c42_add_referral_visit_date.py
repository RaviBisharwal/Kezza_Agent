"""Store the planned visit date separately from the date a referral was added."""

import sqlalchemy as sa
from alembic import op

revision = "ef1b709a5c42"
down_revision = "d46a75c1f92b"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("referrals", sa.Column("visit_date", sa.Date(), nullable=True))


def downgrade():
    op.drop_column("referrals", "visit_date")
