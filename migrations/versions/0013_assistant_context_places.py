"""Store multiple places in assistant message context."""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"


def upgrade():
    op.add_column("assistant_turns", sa.Column("places", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("assistant_turns", "places")
