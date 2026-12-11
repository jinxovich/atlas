"""Allow saving individual route options from the same assistant answer."""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"


def upgrade():
    with op.batch_alter_table("trips") as batch:
        batch.add_column(
            sa.Column("route_option", sa.Integer(), server_default="0", nullable=False)
        )
        batch.drop_constraint("trip_assistant_turn", type_="unique")
        batch.create_unique_constraint(
            "trip_assistant_route", ["account_id", "assistant_turn_id", "route_option"]
        )
        batch.create_check_constraint(
            "trip_route_option",
            "route_option BETWEEN 0 AND 3 AND (route_option = 0 OR assistant_turn_id IS NOT NULL)",
        )


def downgrade():
    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM trips WHERE route_option > 0 LIMIT 1"))
        .first()
    ):
        raise RuntimeError(
            "Cannot downgrade while trips reference saved route options."
        )
    with op.batch_alter_table("trips") as batch:
        batch.drop_constraint("trip_route_option", type_="check")
        batch.drop_constraint("trip_assistant_route", type_="unique")
        batch.create_unique_constraint(
            "trip_assistant_turn", ["account_id", "assistant_turn_id"]
        )
        batch.drop_column("route_option")
