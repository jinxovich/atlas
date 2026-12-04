import argparse
import gzip
import json
from itertools import batched
from pathlib import Path

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from .config import Settings
from .db import make_engine
from .models import Place


def load_catalog(path: Path) -> int:
    engine = make_engine(Settings.from_environment())
    insert = postgres_insert if engine.dialect.name == "postgresql" else sqlite_insert
    written = 0
    previously_listed: set[str] = set()
    try:
        with (
            engine.begin() as connection,
            gzip.open(path, "rt", encoding="utf-8") as stream,
        ):
            for batch in batched((json.loads(line) for line in stream), 350):
                if not written and "atlas_listed" in batch[0]:
                    previously_listed = set(
                        connection.scalars(
                            select(Place.id).where(
                                Place.kind.in_(("city", "airport")), Place.atlas_listed
                            )
                        )
                    )
                previously_listed.difference_update(item["id"] for item in batch)
                statement = insert(Place.__table__).values(list(batch))
                fields = {
                    column.name: statement.excluded[column.name]
                    for column in Place.__table__.columns
                    if column.name != "id" and column.name in batch[0]
                }
                connection.execute(
                    statement.on_conflict_do_update(index_elements=["id"], set_=fields)
                )
                written += len(batch)
            # Places dropped by the source can still have visits in the journal.
            for missing in batched(previously_listed, 350):
                connection.execute(
                    update(Place)
                    .where(Place.id.in_(missing))
                    .values(atlas_listed=False)
                )
    finally:
        engine.dispose()
    return written


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("catalog", type=Path)
    print(f"Imported {load_catalog(parser.parse_args().catalog)} places")
