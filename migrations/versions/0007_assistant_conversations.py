"""Add separate conversations while preserving existing turns and trip links."""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"


def upgrade():
    op.create_table(
        "assistant_conversations",
        sa.Column(
            "account_id", sa.Integer(), sa.ForeignKey("accounts.id"), primary_key=True
        ),
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("title", sa.String(80)),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "assistant_conversation_turns",
        sa.Column("account_id", sa.Integer(), primary_key=True),
        sa.Column("turn_id", sa.String(36), primary_key=True),
        sa.Column("conversation_id", sa.String(36), nullable=False),
        sa.ForeignKeyConstraint(
            ["account_id", "turn_id"],
            ["assistant_turns.account_id", "assistant_turns.id"],
        ),
        sa.ForeignKeyConstraint(
            ["account_id", "conversation_id"],
            ["assistant_conversations.account_id", "assistant_conversations.id"],
        ),
    )
    op.create_index(
        "ix_conversation_turns_account_chat",
        "assistant_conversation_turns",
        ["account_id", "conversation_id"],
    )


def downgrade():
    op.drop_table("assistant_conversation_turns")
    op.drop_table("assistant_conversations")
