"""Save the passport country used for trip planning."""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"


def upgrade():
    op.add_column("accounts", sa.Column("passport_country", sa.String(2)))


def downgrade():
    op.drop_column("accounts", "passport_country")
