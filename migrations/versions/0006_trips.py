"""Store planned and completed trips per account."""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade():
    op.create_table(
        "trips",
        sa.Column(
            "account_id", sa.Integer(), sa.ForeignKey("accounts.id"), primary_key=True
        ),
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("start_on", sa.Date()),
        sa.Column("end_on", sa.Date()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("assistant_turn_id", sa.String(36)),
        sa.CheckConstraint("status IN ('planned','completed')", name="trip_status"),
        sa.CheckConstraint("start_on <= end_on", name="trip_date_order"),
        sa.ForeignKeyConstraint(
            ["account_id", "assistant_turn_id"],
            ["assistant_turns.account_id", "assistant_turns.id"],
            name="trip_assistant_turn_fk",
        ),
        sa.UniqueConstraint(
            "account_id", "assistant_turn_id", name="trip_assistant_turn"
        ),
    )


def downgrade():
    op.drop_table("trips")
