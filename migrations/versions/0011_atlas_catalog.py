"""Store which places appear in the atlas catalog."""

import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"


def upgrade():
    op.add_column(
        "places",
        sa.Column(
            "atlas_listed", sa.Boolean(), nullable=False, server_default=sa.true()
        ),
    )


def downgrade():
    op.drop_column("places", "atlas_listed")
