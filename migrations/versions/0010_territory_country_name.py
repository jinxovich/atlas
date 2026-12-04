"""Store country labels for cities in territories absent from the country catalog."""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"


def upgrade():
    op.add_column("places", sa.Column("territory_country_name", sa.String(250)))


def downgrade():
    op.drop_column("places", "territory_country_name")
