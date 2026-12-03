"""Index the coordinate lookup for cities on the map."""

from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade():
    op.create_index(
        "ix_places_kind_coordinates", "places", ["kind", "latitude", "longitude"]
    )


def downgrade():
    op.drop_index("ix_places_kind_coordinates", table_name="places")
