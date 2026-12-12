"""Let a manual points grant carry a request id so a retry cannot credit a wallet twice."""

import sqlalchemy as sa
from alembic import op

revision = "3b8e5c1d7a94"
down_revision = "71c02df76309"
branch_labels = None
depends_on = None

CONSTRAINT = "uq_points_ledger_patient_request_id"


def upgrade() -> None:
    # Existing rows keep NULL, which the unique constraint treats as distinct.
    op.add_column("points_ledger", sa.Column("request_id", sa.Uuid(), nullable=True))
    op.create_unique_constraint(CONSTRAINT, "points_ledger", ["patient_id", "request_id"])


def downgrade() -> None:
    op.drop_constraint(CONSTRAINT, "points_ledger", type_="unique")
    op.drop_column("points_ledger", "request_id")
