"""Link a private Trip Supporter conversation to each account and trip."""

import sqlalchemy as sa
from alembic import context, op

revision = "0020"
down_revision = "0019"


def upgrade():
    op.create_table(
        "trip_conversations",
        sa.Column("account_id", sa.Integer(), primary_key=True),
        sa.Column("owner_id", sa.Integer(), primary_key=True),
        sa.Column("trip_id", sa.String(36), primary_key=True),
        sa.Column("conversation_id", sa.String(36), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id", "trip_id"], ["trips.account_id", "trips.id"]
        ),
        sa.ForeignKeyConstraint(
            ["account_id", "conversation_id"],
            ["assistant_conversations.account_id", "assistant_conversations.id"],
        ),
        sa.UniqueConstraint(
            "account_id", "conversation_id", name="trip_conversation_chat"
        ),
    )


def downgrade():
    if context.is_offline_mode():
        raise RuntimeError(
            "Run this downgrade against the database to check for trip conversations."
        )
    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM trip_conversations LIMIT 1"))
        .first()
    ):
        raise RuntimeError("Cannot downgrade while trips have private conversations.")
    op.drop_table("trip_conversations")
