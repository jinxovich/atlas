import csv
import gzip
import json
from zipfile import ZipFile

from shapely.strtree import STRtree
from sqlalchemy.orm import Session

from scripts.prepare_geography import airport_rows, city_rows, place
from trip_jinx.config import Settings
from trip_jinx.db import make_engine
from trip_jinx.load_catalog import load_catalog
from trip_jinx.models import Base, Place


def test_city_catalog_lists_larger_settlements_and_regional_centres(tmp_path):
    source = tmp_path / "cities500.zip"
    rows = []
    for identifier, code, population in [
        ("village", "PPL", 2_500),
        ("city", "PPL", 10_000),
        ("capital", "PPLC", 400),
        ("centre", "PPLA", 9_000),
        ("neighbourhood", "PPLX", 25_000),
    ]:
        row = [identifier, identifier, "", "", "12", "48", "P", code] + [""] * 11
        row[14] = str(population)
        rows.append("\t".join(row))
    with ZipFile(source, "w") as archive:
        archive.writestr("cities500.txt", "\n".join(rows))

    places = list(city_rows(source, {}, [], STRtree([]), {}, {}, {}))
    assert {item["id"] for item in places if item["atlas_listed"]} == {
        "city:city",
        "city:capital",
        "city:centre",
    }


def test_airport_catalog_lists_active_civilian_airports(tmp_path):
    source = tmp_path / "airports.csv"
    common = {
        "latitude_deg": "12",
        "longitude_deg": "48",
        "gps_code": "",
        "ident": "",
        "iata_code": "",
        "iso_country": "",
        "iso_region": "",
        "municipality": "",
        "local_code": "",
        "keywords": "",
    }
    airports = [
        ("public", "Regional Airport", "small_airport", "yes"),
        ("private", "Private Airstrip", "small_airport", "no"),
        ("military", "Example Air Force Base", "medium_airport", "yes"),
        ("joint", "Civil Airport / Example Air Base", "large_airport", "yes"),
        ("closed", "Closed Airport", "closed", "no"),
        ("water", "Example Seaplane Base", "seaplane_base", "yes"),
    ]
    with source.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(
            stream, fieldnames=[*common, "id", "name", "type", "scheduled_service"]
        )
        writer.writeheader()
        for identifier, name, airport_type, scheduled in airports:
            writer.writerow(
                dict(
                    common,
                    id=identifier,
                    name=name,
                    type=airport_type,
                    scheduled_service=scheduled,
                )
            )

    places = list(airport_rows(source, {}, {}, {}))
    assert {item["id"]: item["name"] for item in places if item["atlas_listed"]} == {
        "airport:public": "Regional Airport",
        "airport:joint": "Civil Airport",
    }


def test_catalog_refresh_unlists_missing_places_without_deleting_them(
    tmp_path, monkeypatch
):
    database_url = f"sqlite:///{(tmp_path / 'catalog.sqlite3').as_posix()}"
    monkeypatch.setenv("DATABASE_URL", database_url)
    engine = make_engine(Settings(database_url=database_url))
    Base.metadata.create_all(engine)
    archive = tmp_path / "places.jsonl.gz"

    def refresh(rows):
        with gzip.open(archive, "wt", encoding="utf-8") as stream:
            for row in rows:
                stream.write(json.dumps(row) + "\n")
        return load_catalog(archive)

    try:
        assert (
            refresh(
                [
                    place("city:still", "city", "Still listed", 0, 0),
                    place("airport:gone", "airport", "Removed by source", 0, 0),
                ]
            )
            == 2
        )
        assert refresh([place("city:still", "city", "Still listed", 0, 0)]) == 1
        with Session(engine) as db:
            assert db.get(Place, "city:still").atlas_listed
            assert not db.get(Place, "airport:gone").atlas_listed
    finally:
        engine.dispose()
