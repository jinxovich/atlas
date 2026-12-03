"""Store optional travel preferences per account."""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"


def upgrade():
    op.add_column("accounts", sa.Column("display_name", sa.String(80)))
    op.add_column("accounts", sa.Column("home_city", sa.String(120)))
    op.add_column("accounts", sa.Column("travel_preferences", sa.String(1000)))


def downgrade():
    op.drop_column("accounts", "travel_preferences")
    op.drop_column("accounts", "home_city")
    op.drop_column("accounts", "display_name")
