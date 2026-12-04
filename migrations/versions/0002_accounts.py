"""Keep sessions and journals under individual accounts."""

from os import environ

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"

JOURNAL_TABLES = {"marks": "place_id", "visits": "id"}
SCOPED_TABLES = (*JOURNAL_TABLES, "login_sessions")
PRIMARY_KEY_NAMES = {"pk": "%(table_name)s_pkey"}


def upgrade():
    accounts = op.create_table(
        "accounts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("username", sa.String(80), nullable=False, unique=True),
        sa.Column("password_hash", sa.String(256)),
    )
    username = environ.get("OWNER_USERNAME", "owner")
    op.execute(accounts.insert().values(username=username))
    owner_id = sa.select(accounts.c.id).where(accounts.c.username == username)
    for table in SCOPED_TABLES:
        op.add_column(table, sa.Column("account_id", sa.Integer(), nullable=True))
        scoped = sa.table(table, sa.column("account_id", sa.Integer()))
        op.execute(scoped.update().values(account_id=owner_id.scalar_subquery()))
        with op.batch_alter_table(table, naming_convention=PRIMARY_KEY_NAMES) as batch:
            batch.alter_column("account_id", existing_type=sa.Integer(), nullable=False)
            batch.create_foreign_key(
                f"{table}_account_id_fkey", "accounts", ["account_id"], ["id"]
            )
            if table in JOURNAL_TABLES:
                batch.drop_constraint(f"{table}_pkey", type_="primary")
                batch.create_primary_key(
                    f"{table}_pkey", ["account_id", JOURNAL_TABLES[table]]
                )


def downgrade():
    accounts = sa.table("accounts")
    count = op.get_bind().scalar(sa.select(sa.func.count()).select_from(accounts))
    if count != 1:
        raise RuntimeError("The previous schema can only store a single account.")
    for table in SCOPED_TABLES:
        with op.batch_alter_table(table, naming_convention=PRIMARY_KEY_NAMES) as batch:
            batch.drop_constraint(f"{table}_account_id_fkey", type_="foreignkey")
            if table in JOURNAL_TABLES:
                batch.drop_constraint(f"{table}_pkey", type_="primary")
                batch.create_primary_key(f"{table}_pkey", [JOURNAL_TABLES[table]])
            batch.drop_column("account_id")
    op.drop_table("accounts")
