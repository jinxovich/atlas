"""Store the existing owner's administrative access in the database."""

from os import environ

import sqlalchemy as sa
from alembic import context, op

revision = "0016_admin"
down_revision = "0015"


def upgrade():
    op.add_column(
        "accounts",
        sa.Column("is_admin", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    accounts = sa.table(
        "accounts",
        sa.column("id", sa.Integer()),
        sa.column("username", sa.String()),
        sa.column("password_hash", sa.String()),
        sa.column("is_admin", sa.Boolean()),
    )
    owner = environ.get("OWNER_USERNAME")
    # The original owner is the only account whose password hash lives outside the DB.
    match = (
        accounts.c.username == owner if owner else accounts.c.password_hash.is_(None)
    )
    owner_id = (
        sa.select(sa.func.min(accounts.c.id))
        .where(match)
        .having(sa.func.count() == 1)
        .scalar_subquery()
    )
    grant = accounts.update().where(accounts.c.id == owner_id).values(is_admin=True)
    if context.is_offline_mode():
        op.execute(grant)
    elif op.get_bind().execute(grant).rowcount != 1:
        raise RuntimeError(
            "Could not identify one initial administrator. Check OWNER_USERNAME."
        )
    else:
        print("Administrative access stored for the existing owner account.")


def downgrade():
    op.drop_column("accounts", "is_admin")
