"""Editable plans, trip access and booking documents."""

import sqlalchemy as sa
from alembic import context, op

revision = "0019"
down_revision = "0018"


def upgrade():
    with op.batch_alter_table("trips") as batch:
        batch.add_column(sa.Column("workspace", sa.JSON()))
        batch.add_column(
            sa.Column(
                "workspace_version", sa.Integer(), server_default="0", nullable=False
            )
        )
        batch.add_column(sa.Column("share_hash", sa.String(64)))
        batch.create_unique_constraint("uq_trips_share_hash", ["share_hash"])
    op.create_table(
        "trip_members",
        sa.Column("owner_id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.String(36), primary_key=True),
        sa.Column(
            "account_id", sa.Integer(), sa.ForeignKey("accounts.id"), primary_key=True
        ),
        sa.Column("role", sa.String(6), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id", "trip_id"],
            ["trips.account_id", "trips.id"],
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("role IN ('viewer', 'editor')", name="trip_member_role"),
    )
    op.create_index("ix_trip_members_account_id", "trip_members", ["account_id"])
    op.create_table(
        "trip_documents",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("trip_id", sa.String(36), nullable=False),
        sa.Column("item_id", sa.String(36), nullable=False),
        sa.Column(
            "uploader_id", sa.Integer(), sa.ForeignKey("accounts.id"), nullable=False
        ),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ready", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id", "trip_id"],
            ["trips.account_id", "trips.id"],
            ondelete="CASCADE",
        ),
    )
    op.create_index("ix_trip_documents_trip", "trip_documents", ["owner_id", "trip_id"])
    op.create_index(
        "ix_trip_documents_ready_item",
        "trip_documents",
        ["owner_id", "trip_id", "item_id"],
        unique=True,
        postgresql_where=sa.text("ready"),
        sqlite_where=sa.text("ready"),
    )
    op.create_table(
        "trip_document_parts",
        sa.Column(
            "document_id",
            sa.String(36),
            sa.ForeignKey("trip_documents.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("index", sa.Integer(), primary_key=True),
        sa.Column("content", sa.LargeBinary(), nullable=False),
    )


def downgrade():
    if context.is_offline_mode():
        raise RuntimeError(
            "Run this downgrade against the database to check for saved trip data."
        )
    if (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT EXISTS (SELECT 1 FROM trips WHERE workspace_version > 0 OR share_hash IS NOT NULL)"
                " OR EXISTS (SELECT 1 FROM trip_members) OR EXISTS (SELECT 1 FROM trip_documents)"
            )
        )
        .scalar()
    ):
        raise RuntimeError("Cannot downgrade while trips contain workspace data.")
    op.drop_table("trip_document_parts")
    op.drop_table("trip_documents")
    op.drop_table("trip_members")
    with op.batch_alter_table("trips") as batch:
        batch.drop_constraint("uq_trips_share_hash", type_="unique")
        batch.drop_column("share_hash")
        batch.drop_column("workspace_version")
        batch.drop_column("workspace")
