"""Store IATA codes for airports with scheduled service."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade():
    op.add_column("places", sa.Column("scheduled_iata", sa.String(3)))
    op.create_index("ix_places_scheduled_iata", "places", ["scheduled_iata"])


def downgrade():
    op.drop_index("ix_places_scheduled_iata", table_name="places")
    op.drop_column("places", "scheduled_iata")
