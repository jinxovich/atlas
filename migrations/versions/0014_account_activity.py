"""Record account creation and the last successful login."""

import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"


def upgrade():
    op.add_column("accounts", sa.Column("created_at", sa.DateTime(timezone=True)))
    op.add_column("accounts", sa.Column("last_login_at", sa.DateTime(timezone=True)))


def downgrade():
    op.drop_column("accounts", "last_login_at")
    op.drop_column("accounts", "created_at")
