"""Store completed Trip Supporter conversations per account."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade():
    op.create_table(
        "assistant_turns",
        sa.Column(
            "account_id", sa.Integer(), sa.ForeignKey("accounts.id"), primary_key=True
        ),
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("place", sa.JSON()),
        sa.Column("reply", sa.JSON(), nullable=False),
    )
    op.create_index(
        "ix_assistant_turns_account_created",
        "assistant_turns",
        ["account_id", "created_at", "id"],
    )


def downgrade():
    op.drop_index("ix_assistant_turns_account_created", table_name="assistant_turns")
    op.drop_table("assistant_turns")
