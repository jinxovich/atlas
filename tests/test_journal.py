from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from trip_jinx import entry
from trip_jinx.auth import password_hasher
from trip_jinx.config import Settings
from trip_jinx.db import make_engine
from trip_jinx.journal import normalize
from trip_jinx.main import create_app
from trip_jinx.models import Base, Place

PASSWORD = "temporary-test-password"


def place(place_id, kind, name, *, country=None, region=None, code=None):
    return Place(
        id=place_id,
        kind=kind,
        name=name,
        name_local=None,
        search_text=normalize(f"{name} {code or ''}"),
        country_id=country,
        region_id=region,
        latitude=0,
        longitude=0,
        code=code,
    )


@pytest.fixture
def app():
    settings = Settings(
        database_url="sqlite://",
        owner_password_hash=password_hasher.hash(PASSWORD),
    )
    engine = make_engine(settings)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all(
            [
                place("country:USA", "country", "США"),
                place("country:TUR", "country", "Турция"),
            ]
        )
        db.flush()
        db.add(place("region:NY", "region", "Штат Нью-Йорк", country="country:USA"))
        db.flush()
        db.add_all(
            [
                place(
                    "city:NYC",
                    "city",
                    "Нью-Йорк",
                    country="country:USA",
                    region="region:NY",
                ),
                place(
                    "airport:IST",
                    "airport",
                    "Стамбул",
                    country="country:TUR",
                    code="IST",
                ),
            ]
        )
        db.commit()
    try:
        yield create_app(settings, engine)
    finally:
        engine.dispose()


def log_in(client):
    return client.post(
        "/api/auth/login", json={"username": "jinx", "password": PASSWORD}
    )


@pytest.fixture
def entry_edition():
    return entry.Edition.model_validate(
        {
            "passport": "RU",
            "checked_on": "2026-12-03",
            "rules": [
                {
                    "country_id": "country:TUR",
                    "mode": "free",
                    "summary": "Тестовая запись",
                    "sources": [{"label": "Источник", "url": "https://example.com/"}],
                    "valid_from": "2026-11-01",
                    "valid_through": "2027-01-31",
                }
            ],
        }
    )


def test_entry_rules_match_passport_and_effective_dates(entry_edition):
    edition = entry_edition
    checked_on = edition.checked_on
    assert edition.current_rules("RU", checked_on) == edition.rules
    assert edition.current_rules("other", checked_on) == []
    assert edition.current_rules("RU", checked_on - timedelta(days=1)) == []
    assert not edition.rules[0].applies(date(2026, 10, 31))
    assert edition.rules[0].applies(date(2026, 11, 1))
    assert edition.current_rules("RU", date(2027, 1, 31)) == edition.rules
    assert edition.current_rules("RU", date(2027, 2, 1)) == []

    rule = edition.rules[0].model_copy(update={"valid_through": None})
    edition = edition.model_copy(update={"rules": [rule]})
    assert edition.current_rules("RU", checked_on + entry.REVIEW_INTERVAL) == []


def test_entry_guide_returns_verified_catalog_matches_for_the_owner(
    app, entry_edition, monkeypatch
):
    rule = entry_edition.rules[0].model_copy(
        update={"valid_from": None, "valid_through": None}
    )
    absent = rule.model_copy(update={"country_id": "country:XXX"})
    edition = entry_edition.model_copy(
        update={"checked_on": datetime.now(UTC).date(), "rules": [rule, absent]}
    )
    monkeypatch.setattr(entry, "load_edition", lambda: edition)
    with TestClient(app) as client:
        assert client.get("/api/entry").status_code == 401
        assert log_in(client).status_code == 200
        guide = client.get("/api/entry").json()
        assert guide["checked_on"] == edition.checked_on.isoformat()
        assert [rule["country"]["id"] for rule in guide["rules"]] == ["country:TUR"]
        assert guide["rules"][0]["sources"][0]["url"] == "https://example.com/"
        other = client.get("/api/entry", params={"passport": "other"}).json()
        assert other["rules"] == []
        assert other["checked_on"] is None


def test_access_and_session_revocation(app):
    with TestClient(app) as client:
        assert client.get("/api/journal").status_code == 401
        assert (
            client.post(
                "/api/auth/login", json={"username": "jinx", "password": "wrong"}
            ).status_code
            == 401
        )
        assert log_in(client).status_code == 200
        cookie = client.cookies.get("trip_jinx_session")
        assert client.get("/api/auth/session").json() == {"username": "jinx"}
        assert client.post("/api/auth/logout").status_code == 204
        client.cookies.set("trip_jinx_session", cookie)
        assert client.get("/api/journal").status_code == 401


def test_marks_sync_and_roll_up_without_counting_transit(app):
    with TestClient(app) as laptop, TestClient(app) as phone:
        assert log_in(laptop).status_code == log_in(phone).status_code == 200
        assert laptop.put("/api/journal/marks/city:NYC").status_code == 204
        assert laptop.put("/api/journal/marks/city:NYC").status_code == 204
        assert laptop.put("/api/journal/marks/airport:IST").status_code == 204
        result = phone.get("/api/journal").json()
        assert set(result["visited_ids"]) == {
            "city:NYC",
            "region:NY",
            "country:USA",
            "airport:IST",
        }
        assert result["counts"] == {"city": 1, "region": 1, "country": 1, "airport": 1}
        places = phone.get("/api/places", params={"q": "IST", "kind": "airport"}).json()
        assert places[0]["id"] == "airport:IST"


def test_repeated_visits_dates_and_removal(app):
    with TestClient(app) as client:
        assert log_in(client).status_code == 200
        first = str(uuid4())
        second = str(uuid4())
        url = "/api/journal/places/city:NYC/visits"
        assert client.post(url, json={"id": first, "date": "2018"}).status_code == 201
        assert client.post(url, json={"id": first, "date": "2018"}).status_code == 201
        assert client.post(url, json={"id": second}).status_code == 201
        assert (
            client.post(
                url, json={"id": str(uuid4()), "date": "2024-02-30"}
            ).status_code
            == 422
        )
        assert (
            client.patch(
                f"/api/journal/visits/{second}", json={"date": "2024-05"}
            ).json()["date"]
            == "2024-05"
        )
        result = client.get("/api/journal").json()
        assert len(result["entries"][0]["visits"]) == 2
        assert result["counts"]["country"] == 1
        assert client.delete(f"/api/journal/visits/{first}").status_code == 204
        assert client.get("/api/journal").json()["counts"]["country"] == 1
        assert client.delete(f"/api/journal/visits/{second}").status_code == 204
        assert client.get("/api/journal").json()["visited_ids"] == []


def test_mutations_reject_other_origins(app):
    with TestClient(app) as client:
        assert log_in(client).status_code == 200
        result = client.put(
            "/api/journal/marks/city:NYC", headers={"Origin": "https://example.org"}
        )
        assert result.status_code == 403
        assert client.get("/api/journal").json()["entries"] == []
