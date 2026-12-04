"""Store visit end dates and notes."""

import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"


def upgrade():
    op.add_column("visits", sa.Column("end_date", sa.String(10), nullable=True))
    op.add_column("visits", sa.Column("note", sa.String(500), nullable=True))


def downgrade():
    op.drop_column("visits", "note")
    op.drop_column("visits", "end_date")
