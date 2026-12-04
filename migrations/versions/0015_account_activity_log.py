"""Keep visit and trip creation events in the owner's activity log."""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"


def upgrade():
    activity = op.create_table(
        "account_activity",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "account_id", sa.Integer(), sa.ForeignKey("accounts.id"), nullable=False
        ),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "action IN ('visit_added', 'trip_created')", name="account_activity_action"
        ),
    )
    for table, action in (("visits", "visit_added"), ("trips", "trip_created")):
        source = sa.table(table, sa.column("account_id"), sa.column("created_at"))
        op.execute(
            activity.insert().from_select(
                ["account_id", "action", "occurred_at"],
                sa.select(source.c.account_id, sa.literal(action), source.c.created_at),
            )
        )
    op.create_index(
        "ix_account_activity_time", "account_activity", ["occurred_at", "id"]
    )


def downgrade():
    op.drop_table("account_activity")
