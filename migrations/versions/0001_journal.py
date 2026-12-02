"""Create the journal catalog, visits and owner sessions."""

import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None


def upgrade():
    op.create_table(
        "places",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("name", sa.String(250), nullable=False),
        sa.Column("name_local", sa.String(250)),
        sa.Column("search_text", sa.Text(), nullable=False),
        sa.Column("country_id", sa.String(64), sa.ForeignKey("places.id")),
        sa.Column("region_id", sa.String(64), sa.ForeignKey("places.id")),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("code", sa.String(24)),
        sa.Column("importance", sa.BigInteger(), nullable=False),
        sa.CheckConstraint(
            "kind IN ('country','region','city','airport')", name="place_kind"
        ),
    )
    for column in ("country_id", "region_id", "kind"):
        op.create_index(f"ix_places_{column}", "places", [column])
    op.create_table(
        "marks",
        sa.Column(
            "place_id", sa.String(64), sa.ForeignKey("places.id"), primary_key=True
        ),
    )
    op.create_table(
        "visits",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "place_id", sa.String(64), sa.ForeignKey("places.id"), nullable=False
        ),
        sa.Column("date", sa.String(10)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_visits_place_id", "visits", ["place_id"])
    op.create_table(
        "login_sessions",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_login_sessions_expires_at", "login_sessions", ["expires_at"])


def downgrade():
    for table in ("login_sessions", "visits", "marks", "places"):
        op.drop_table(table)
