"""Store per-account travel bookmarks."""

import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"


def upgrade():
    op.create_table(
        "bookmarks",
        sa.Column(
            "account_id", sa.Integer(), sa.ForeignKey("accounts.id"), primary_key=True
        ),
        sa.Column(
            "place_id", sa.String(64), sa.ForeignKey("places.id"), primary_key=True
        ),
    )


def downgrade():
    op.drop_table("bookmarks")
