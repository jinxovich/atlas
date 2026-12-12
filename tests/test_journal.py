import json
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from io import BytesIO
from secrets import token_urlsafe
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from openai import AsyncOpenAI
from sqlalchemy.orm import Session

from trip_jinx import (
    assistant,
    assistant_tools,
    auth,
    entry,
    flight_search,
    road_routes,
)
from trip_jinx.auth import COOKIE, password_hasher, token_hash
from trip_jinx.config import Settings
from trip_jinx.db import make_engine
from trip_jinx.journal import normalize
from trip_jinx.main import create_app
from trip_jinx.models import Account, AssistantConversation, AssistantTurn, Base, Place


def test_trip_workspace_edit_share_and_private_pdf(app):
    with TestClient(app) as owner, TestClient(app) as guest, TestClient(app) as public:
        assert log_in(owner).status_code == 200
        assert log_in(guest, "traveler", GUEST_PASSWORD).status_code == 200
        trip = owner.post(
            "/api/trips",
            json={
                "title": "Семейная поездка",
                "status": "planned",
                "start_on": "2027-01-21",
                "end_on": "2027-01-23",
            },
        ).json()
        root = f"/api/trips/{trip['id']}"
        plan = root + "/workspace"
        assert guest.get(plan).status_code == 404
        response = owner.patch(
            plan,
            json={
                "revision": 0,
                "action": "save",
                "item": {
                    "kind": "flight",
                    "title": "Перелёт",
                    "place_id": "airport:IST",
                    "start_at": "2027-01-21T09:00:00-05:00",
                    "end_at": "2027-01-21T23:10:00+03:00",
                    "detail": "Личная заметка",
                },
            },
        )
        assert response.status_code == 200
        item = response.json()["items"][0]
        assert response.json()["revision"] == 1
        booking = {
            "provider": "Рейс 123",
            "reference": "PRIVATE-CODE",
            "address": "Личный адрес",
        }
        edit = {
            "revision": 1,
            "action": "booking",
            "item_id": item["id"],
            "booking": booking,
        }
        assert owner.patch(plan, json=edit).status_code == 200
        assert owner.patch(plan, json=edit).status_code == 409

        payload = b"%PDF-1.7\n" + b"x" * 29000
        upload = owner.post(
            root + "/documents",
            json={
                "item_id": item["id"],
                "name": "билет.pdf",
                "size": len(payload),
            },
        ).json()
        file = f"{root}/documents/{upload['id']}"
        assert owner.put(file).status_code == 409
        assert guest.get(file).status_code == 404
        for index, offset in enumerate(range(0, len(payload), upload["chunk_size"])):
            part = f"{file}/parts/{index}"
            data = payload[offset : offset + upload["chunk_size"]]
            assert owner.put(part, content=data).status_code == 204
            assert owner.put(part, content=data).status_code == 204
        assert owner.put(file).status_code == 200
        assert owner.get(file).content == payload

        link = owner.put(root + "/share").json()
        preview = public.post("/api/trips/shared", json=link)
        assert preview.status_code == 200
        assert preview.json()["items"][0]["title"] == "Перелёт"
        assert (
            "PRIVATE-CODE" not in preview.text and "Личная заметка" not in preview.text
        )
        assert public.get(file).status_code == 401
        assert owner.delete(root + "/share").status_code == 204
        assert public.post("/api/trips/shared", json=link).status_code == 404

        add_member = {"username": "traveler", "role": "viewer"}
        assert owner.put(root + "/members", json=add_member).status_code == 200
        assert guest.get("/api/trips").json()[0]["role"] == "viewer"
        assert guest.get(file).content == payload
        assert guest.patch(plan, json={**edit, "revision": 2}).status_code == 403
        assert guest.put(root + "/share").status_code == 403
        assert (
            owner.put(
                root + "/members", json={**add_member, "role": "editor"}
            ).status_code
            == 200
        )
        assert guest.patch(plan, json={**edit, "revision": 2}).status_code == 200
        assert owner.delete(root + "/members/traveler").status_code == 204
        assert guest.get(plan).status_code == 404
        assert guest.get(file).status_code == 404


PASSWORD = "temporary-test-password"
GUEST_PASSWORD = "another-temporary-password"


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
                Account(username="owner", is_admin=True),
                Account(
                    username="traveler",
                    password_hash=password_hasher.hash(GUEST_PASSWORD),
                ),
            ]
        )
        db.add_all(
            [
                place("country:USA", "country", "США", code="US"),
                place("country:TUR", "country", "Турция", code="TR"),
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


def log_in(client, username="owner", password=PASSWORD):
    return client.post(
        "/api/auth/login", json={"username": username, "password": password}
    )


@pytest.fixture
def flight_catalog(app):
    with Session(app.state.engine) as db:
        new_york = db.get(Place, "city:NYC")
        new_york.latitude, new_york.longitude = 40.71, -74.01
        istanbul = place("city:IST", "city", "Стамбул", country="country:TUR")
        istanbul.latitude, istanbul.longitude, istanbul.importance = (
            41.01,
            28.95,
            10_000_000,
        )
        jfk = place(
            "airport:JFK",
            "airport",
            "John F Kennedy Airport",
            country="country:USA",
            code="JFK",
        )
        jfk.latitude, jfk.longitude, jfk.scheduled_iata = 40.64, -73.78, "JFK"
        ist = db.get(Place, "airport:IST")
        ist.latitude, ist.longitude, ist.scheduled_iata = 41.22, 28.75, "IST"
        ist.importance = 250000
        saw = place(
            "airport:SAW", "airport", "Sabihа Gökçen", country="country:TUR", code="SAW"
        )
        saw.latitude, saw.longitude, saw.scheduled_iata = 40.90, 29.31, "SAW"
        outside = place(
            "airport:ABC",
            "airport",
            "Remote airport",
            country="country:TUR",
            code="ABC",
        )
        outside.latitude, outside.longitude, outside.scheduled_iata = 39, 42, "ABC"
        db.add_all([istanbul, jfk, saw, outside])
        db.commit()
    return app


def test_flights_resolve_city_and_country_and_prepare_search_links(flight_catalog):
    departure = date.today() + timedelta(days=14)
    with TestClient(flight_catalog) as client:
        assert client.get("/api/flights/destinations/country:TUR").status_code == 401
        assert log_in(client).status_code == 200
        from_city = client.get("/api/flights/airports", params={"q": "Нью-Йорк"}).json()
        assert [item["code"] for item in from_city] == ["JFK"]
        city = client.get("/api/flights/destinations/city:IST").json()
        assert [item["code"] for item in city["airports"]] == ["IST", "SAW"]
        assert 0 < city["airports"][0]["distance_km"] < 100
        country = client.get("/api/flights/destinations/country:TUR").json()
        assert [item["code"] for item in country["airports"]] == ["IST", "ABC", "SAW"]
        assert not country["provider_enabled"]

        payload = {
            "origin_id": "airport:JFK",
            "destination_id": "city:IST",
            "departure": departure.isoformat(),
            "adults": 2,
        }
        response = client.post("/api/flights/prices", json=payload).json()
        assert response["status"] == "unconfigured"
        assert response["offers"] == []
        assert (
            response["alternatives"][0]["url"]
            == f"https://www.aviasales.ru/search/JFK{departure:%d%m}IST2"
        )
        assert (
            client.post(
                "/api/flights/prices", json={**payload, "airport_id": "airport:ABC"}
            ).status_code
            == 422
        )


def test_flights_return_aviasales_prices_for_exact_airports_and_dates(
    flight_catalog, monkeypatch
):
    settings = flight_catalog.state.settings
    flight_catalog.state.settings = replace(
        settings, travelpayouts_api_token="fixture-token"
    )
    departure = date.today() + timedelta(days=14)
    return_date = departure + timedelta(days=7)
    requests = {}
    offer = {
        "origin": "NYC",
        "origin_airport": "JFK",
        "destination": "IST",
        "destination_airport": "IST",
        "price": 48000,
        "departure_at": f"{departure}T10:00:00-05:00",
        "return_at": f"{return_date}T14:00:00+03:00",
        "airline": "TK",
        "flight_number": 10,
        "transfers": 0,
        "return_transfers": 1,
        "duration_to": 565,
        "duration_back": 660,
    }

    def provider(url, *, timeout):
        target = urlsplit(url)
        assert target.netloc == "api.travelpayouts.com"
        assert target.path == "/aviasales/v3/prices_for_dates"
        params = parse_qs(target.query)
        destination = params["destination"][0]
        requests[destination] = params
        if destination == "SAW":
            raise TimeoutError
        return BytesIO(
            json.dumps(
                {
                    "success": True,
                    "currency": "rub",
                    "data": [
                        {**offer, "price": 64000},
                        {**offer, "destination_airport": "ABC", "price": 1000},
                        {
                            **offer,
                            "return_at": f"{departure}T14:00:00+03:00",
                            "price": 2000,
                        },
                        offer,
                        {"price": 20},
                    ],
                }
            ).encode()
        )

    monkeypatch.setattr(flight_search, "urlopen", provider)
    with TestClient(flight_catalog) as client:
        assert log_in(client).status_code == 200
        payload = {
            "origin_id": "airport:JFK",
            "destination_id": "city:IST",
            "departure": departure.isoformat(),
            "return_on": return_date.isoformat(),
            "adults": 2,
        }
        response = client.post("/api/flights/prices", json=payload).json()
        assert response["status"] == "offers"
        assert response["partial"]
        assert [offer["price"] for offer in response["offers"]] == [48000, 64000]
        fare = response["offers"][0]
        assert fare["origin"] == "JFK"
        assert fare["return_transfers"] == 1
        assert fare["flight_number"] == "10"
        assert (
            fare["search_url"]
            == f"https://www.aviasales.ru/search/JFK{departure:%d%m}IST{return_date:%d%m}2"
        )
        assert set(requests) == {"IST", "SAW"}
        assert requests["IST"]["return_at"] == [return_date.isoformat()]
        assert requests["IST"]["one_way"] == ["false"]
        assert "adults" not in requests["IST"]
        assert "fixture-token" not in json.dumps(response)

        old_client = client.post("/api/flights/search", json=payload).json()
        assert old_client["offers"] == []
        assert len(old_client["alternatives"]) == 2
        failed = client.post(
            "/api/flights/prices", json={**payload, "airport_id": "airport:SAW"}
        ).json()
        assert failed["status"] == "unavailable"
        assert len(failed["alternatives"]) == 1


def test_assistant_compares_direct_and_connecting_offers(flight_catalog, monkeypatch):
    settings = replace(
        flight_catalog.state.settings, travelpayouts_api_token="fixture-token"
    )
    tools = assistant_tools.AssistantTools(
        engine=flight_catalog.state.engine, settings=settings, place=None
    )
    departure = date.today() + timedelta(days=14)
    queries = []

    def provider(url, *, timeout):
        params = parse_qs(urlsplit(url).query)
        queries.append(params)
        direct = params.get("direct") == ["true"]
        row = {
            "origin": "JFK",
            "destination": "IST",
            "departure_at": f"{departure}T10:00:00-05:00",
            "price": 11200 if direct else 10000,
            "duration_to": 565 if direct else 900,
            "transfers": 0 if direct else 1,
        }
        return BytesIO(json.dumps({"success": True, "data": [row]}).encode())

    monkeypatch.setattr(flight_search, "urlopen", provider)
    query = assistant_tools.FlightSearch(
        origin_iata="JFK",
        destination_id="airport:IST",
        departure=departure,
        return_on=None,
        adults=1,
    )
    result = tools.find_flights(query)
    assert len(queries) == 2
    assert {q.get("direct", ["false"])[0] for q in queries} == {"false", "true"}
    assert [offer["price"] for offer in result["results"]["offers"]] == [11200, 10000]
    assert result["comparison"] == {"recommended": 0, "cheapest": 1, "fastest": 0}
    route_args = {
        "options": [
            {
                "title": title,
                "directions": [
                    {
                        "legs": [
                            {
                                "mode": "flight",
                                "origin": "Нью-Йорк",
                                "destination": "Стамбул",
                                "detail": "Перелёт.",
                                "departure_at": f"{departure}T07:00:00-05:00",
                                "flight_offer": {
                                    "search": result["search_number"],
                                    "offer": index,
                                    "direction": "outbound",
                                },
                            }
                        ]
                    }
                ],
            }
            for index, title in enumerate(("Прямой рейс", "С пересадкой"), start=1)
        ]
    }
    assert tools.execute("show_route_options", json.dumps(route_args)) == {
        "visible_options": 2
    }
    direct, connecting = tools.route_options
    assert direct.directions[0].timing.minutes == 565
    assert direct.directions[0].legs[0].departure_at.hour == 10
    assert connecting.directions[0].timing.minutes == 900
    assert connecting.directions[0].timing.airport_change is None
    assert connecting.directions[0].timing.overnight_connection is None
    assert connecting.directions[0].timing.needs_check

    cheapest = tools.find_flights(query.model_copy(update={"priority": "price"}))
    assert cheapest["results"]["offers"][0]["price"] == 10000
    assert cheapest["comparison"] == {"recommended": 0, "cheapest": 0, "fastest": 1}

    over_budget = tools.find_flights(
        query.model_copy(update={"max_price": 10500, "max_transfers": 0})
    )
    assert over_budget["comparison"] == {
        "recommended": None,
        "cheapest": None,
        "fastest": None,
    }


def test_city_layer_picks_cities_in_bounds_and_crosses_the_dateline(app):
    east = place("city:east", "city", "Восточный", country="country:USA")
    east.longitude, east.latitude, east.importance = 175, 52, 100
    west = place("city:west", "city", "Западный", country="country:USA")
    west.longitude, west.latitude, west.importance = -176, 53, 75
    south = place("city:south", "city", "Южный", country="country:USA")
    south.longitude, south.latitude, south.importance = 175, 45, 125
    with Session(app.state.engine) as db:
        db.add_all([east, west, south])
        db.commit()

    with TestClient(app) as client:
        path = "/api/places/cities"
        bounds = {"west": 170, "east": -170, "south": 50, "north": 55}
        assert client.get(path, params=bounds).status_code == 401
        assert log_in(client).status_code == 200
        result = client.get(path, params=bounds)
        assert result.status_code == 200
        assert [city["id"] for city in result.json()] == ["city:east", "city:west"]
        assert [
            city["id"]
            for city in client.get(path, params={**bounds, "limit": 1}).json()
        ] == ["city:east"]
        around_origin = {"west": -1, "east": 1, "south": -1, "north": 1}
        assert [
            city["id"] for city in client.get(path, params=around_origin).json()
        ] == ["city:NYC"]
        assert client.get(path, params={**bounds, "north": 49}).status_code == 422


def test_search_can_return_countries_and_cities_together(app):
    with TestClient(app) as client:
        assert log_in(client).status_code == 200
        result = client.get("/api/places", params={"kind": ["country", "city"]})
        assert result.status_code == 200
        assert {place["id"] for place in result.json()} == {
            "country:TUR",
            "country:USA",
            "city:NYC",
        }
        city = client.get("/api/places", params={"kind": "city", "q": "Нью-Йорк"})
        assert [place["id"] for place in city.json()] == ["city:NYC"]


def test_city_and_region_country_labels_in_search_details_and_journal(app):
    with Session(app.state.engine) as db:
        usa = db.get(Place, "country:USA")
        usa.name, usa.name_local = "United States", "США"
        mamoudzou = place("city:MAM", "city", "Мамудзу")
        mamoudzou.territory_country_name = "Франция"
        db.add(mamoudzou)
        db.commit()

    country_names = {"city:NYC": "США", "region:NY": "США", "city:MAM": "Франция"}
    with TestClient(app) as client:
        assert log_in(client).status_code == 200
        results = client.get("/api/places", params={"kind": ["city", "region"]}).json()
        assert {
            place["id"]: place["country_name"] for place in results
        } == country_names

        for place_id, country_name in country_names.items():
            detail = client.get(f"/api/places/{place_id}").json()
            assert detail["country_name"] == country_name
            assert client.put(f"/api/journal/marks/{place_id}").status_code == 204

        journal = client.get("/api/journal").json()
        assert {
            entry["place"]["id"]: entry["place"]["country_name"]
            for entry in journal["entries"]
            if entry["marked"]
        } == country_names


def test_country_places_list_and_search_only_the_selected_category(app):
    with Session(app.state.engine) as db:
        db.add_all(
            [
                place("city:BUF", "city", "Буффало", country="country:USA"),
                place("city:IST", "city", "Стамбул", country="country:TUR", code="IST"),
                place(
                    "airport:JFK",
                    "airport",
                    "Кеннеди",
                    country="country:USA",
                    region="region:NY",
                    code="JFK",
                ),
            ]
        )
        village = place("city:VILLAGE", "city", "Лейквью", country="country:USA")
        village.atlas_listed = False
        air_base = place(
            "airport:BASE", "airport", "Военная авиабаза", country="country:TUR"
        )
        air_base.atlas_listed = False
        db.add_all([village, air_base])
        db.get(Place, "region:NY").name_local = "Нью-Йорк"
        db.commit()

    usa = "/api/places/country:USA/children"
    turkey = "/api/places/country:TUR/children"
    with TestClient(app) as client:
        assert client.get(usa, params={"kind": "city"}).status_code == 401
        assert log_in(client).status_code == 200
        first = client.get(usa, params={"kind": "city", "limit": 1}).json()
        second = client.get(
            usa, params={"kind": "city", "limit": 1, "offset": 1}
        ).json()
        assert first["total"] == second["total"] == 2
        assert first["items"][0]["place"]["id"] == "city:BUF"
        assert second["items"][0]["place"]["id"] == "city:NYC"
        assert second["items"][0]["region_name"] == "Нью-Йорк"
        regions = client.get(usa, params={"kind": "region"}).json()
        assert [item["place"]["id"] for item in regions["items"]] == ["region:NY"]
        airports = client.get(turkey, params={"kind": "airport"}).json()
        assert airports["total"] == 1
        assert [item["place"]["id"] for item in airports["items"]] == ["airport:IST"]
        assert (
            client.get(turkey, params={"kind": "airport", "q": "ist"}).json()
            == airports
        )
        assert client.get("/api/places", params={"q": "Лейквью"}).json() == []
        assert client.get("/api/places", params={"q": "авиабаза"}).json() == []
        cities = client.get(
            "/api/places/cities",
            params={"west": -1, "south": -1, "east": 1, "north": 1},
        ).json()
        assert "city:VILLAGE" not in {city["id"] for city in cities}
        assert client.put("/api/journal/marks/city:VILLAGE").status_code == 204
        entries = client.get("/api/journal").json()["entries"]
        assert any(
            row["place"]["id"] == "city:VILLAGE" and not row["place"]["atlas_listed"]
            for row in entries
        )
        assert client.get(usa, params={"kind": "airport", "q": "ist"}).json() == {
            "items": [],
            "total": 0,
        }
        assert client.get(usa, params={"kind": "country"}).status_code == 422
        assert (
            client.get(
                "/api/places/region:NY/children", params={"kind": "city"}
            ).status_code
            == 404
        )


@pytest.mark.parametrize("kind", ["city", "airport"])
def test_country_places_filter_by_region_before_pagination(app, kind):
    country = "country:USA"
    with Session(app.state.engine) as db:
        db.get(Place, "region:NY").name_local = "Атлантический регион"
        db.add(place("region:WEST", "region", "Западный регион", country=country))
        db.flush()
        db.add_all(
            [
                place(
                    f"{kind}:A", kind, "Port A", country=country, region="region:WEST"
                ),
                place(f"{kind}:B", kind, "Port B", country=country, region="region:NY"),
                place(f"{kind}:C", kind, "Port C", country=country),
                place(f"{kind}:D", kind, "Port D", country=country, region="region:NY"),
            ]
        )
        db.commit()

    with TestClient(app) as client:
        assert log_in(client).status_code == 200
        regions = client.get(f"/api/places/{country}/regions").json()
        assert {region["id"]: region["name"] for region in regions} == {
            "region:NY": "Атлантический регион",
            "region:WEST": "Западный регион",
        }
        params = {"kind": kind, "q": "port", "region_id": "region:NY", "limit": 1}
        for offset, suffix in enumerate(("B", "D")):
            response = client.get(
                f"/api/places/{country}/children", params={**params, "offset": offset}
            )
            assert response.status_code == 200
            page = response.json()
            assert page["total"] == 2
            assert [item["place"]["id"] for item in page["items"]] == [
                f"{kind}:{suffix}"
            ]
        assert client.get(
            f"/api/places/{country}/children", params={**params, "q": "port a"}
        ).json() == {"items": [], "total": 0}


def test_accounts_have_independent_marks_and_visit_ids(app):
    with TestClient(app) as first, TestClient(app) as second:
        assert log_in(first).status_code == 200
        assert log_in(second, "traveler", GUEST_PASSWORD).json() == {
            "username": "traveler",
            "can_manage_accounts": False,
        }
        assert second.get("/api/auth/session").json() == {
            "username": "traveler",
            "can_manage_accounts": False,
        }
        place_id = "city:NYC"
        mark_path = f"/api/journal/marks/{place_id}"
        visits_path = f"/api/journal/places/{place_id}/visits"
        visit_id = str(uuid4())
        visit_path = f"/api/journal/visits/{visit_id}"
        assert first.put(mark_path).status_code == 204
        assert (
            first.post(visits_path, json={"id": visit_id, "date": "2024"}).status_code
            == 201
        )
        assert second.get("/api/journal").json()["entries"] == []

        assert second.patch(visit_path, json={"date": "2025"}).status_code == 404
        assert second.delete(visit_path).status_code == 204
        assert second.put(mark_path).status_code == 204
        assert (
            second.post(visits_path, json={"id": visit_id, "date": "2025"}).status_code
            == 201
        )
        assert second.delete(mark_path).status_code == 204
        after = {
            label: next(
                entry
                for entry in client.get("/api/journal").json()["entries"]
                if entry["place"]["id"] == place_id
            )
            for label, client in (("first", first), ("second", second))
        }
        assert after["first"]["marked"] and not after["second"]["marked"]
        assert after["first"]["visits"] == [
            {"id": visit_id, "date": "2024", "end_date": None, "note": None}
        ]
        assert after["second"]["visits"] == [
            {"id": visit_id, "date": "2025", "end_date": None, "note": None}
        ]


def test_account_migration_keeps_the_existing_owner_journal_and_session(
    tmp_path, monkeypatch
):
    monkeypatch.setenv(
        "DATABASE_URL", f"sqlite:///{(tmp_path / 'journal.sqlite').as_posix()}"
    )
    monkeypatch.setenv("OWNER_USERNAME", "first-owner")
    monkeypatch.setenv("OWNER_PASSWORD_HASH", password_hasher.hash(PASSWORD))
    settings = Settings.from_environment()
    config = Config("alembic.ini")
    command.upgrade(config, "0001")
    engine = make_engine(settings)
    legacy_cookie = token_urlsafe(32)
    visit_id = str(uuid4())
    now = datetime.now(UTC)
    try:
        metadata = sa.MetaData()
        metadata.reflect(
            bind=engine, only=["places", "marks", "visits", "login_sessions"]
        )
        with engine.begin() as connection:
            connection.execute(
                metadata.tables["places"].insert(),
                {
                    "id": "country:TUR",
                    "kind": "country",
                    "name": "Турция",
                    "search_text": "турция",
                    "latitude": 0,
                    "longitude": 0,
                    "importance": 0,
                },
            )
            connection.execute(
                metadata.tables["marks"].insert(), {"place_id": "country:TUR"}
            )
            connection.execute(
                metadata.tables["visits"].insert(),
                {
                    "id": visit_id,
                    "place_id": "country:TUR",
                    "date": "2024",
                    "created_at": now,
                },
            )
            connection.execute(
                metadata.tables["login_sessions"].insert(),
                {
                    "token_hash": token_hash(legacy_cookie),
                    "expires_at": now + timedelta(days=1),
                },
            )
        command.upgrade(config, "head")
        with TestClient(create_app(settings, engine)) as client:
            client.cookies.set(COOKIE, legacy_cookie)
            assert client.get("/api/auth/session").json() == {
                "username": "first-owner",
                "can_manage_accounts": True,
            }
            assert client.get("/api/accounts").json() == [
                {"username": "first-owner", "created_at": None, "last_login_at": None}
            ]
            (activity,) = client.get("/api/accounts/activity").json()["events"]
            assert activity["username"] == "first-owner"
            assert activity["action"] == "visit_added"
            assert datetime.fromisoformat(activity["occurred_at"]) == now
            (saved,) = client.get("/api/journal").json()["entries"]
            assert saved["marked"] and saved["place"]["id"] == "country:TUR"
            assert saved["visits"] == [
                {"id": visit_id, "date": "2024", "end_date": None, "note": None}
            ]
            assert log_in(client, "first-owner").status_code == 200
    finally:
        engine.dispose()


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
        imported = client.get("/api/entry", params={"include_reference": True}).json()
        rules = {rule["country_id"]: rule for rule in imported["rules"]}
        assert rules["country:TUR"]["verified"]
        assert not rules["country:USA"]["verified"]
        assert rules["country:USA"]["mode"] == "visa"
        assert (
            rules["country:USA"]["source_date"]
            == imported["reference_on"]
            == "2026-05-08"
        )
        assert rules["country:USA"]["sources"] == []
        other = client.get("/api/entry", params={"passport": "other"}).json()
        assert other["rules"] == []
        assert other["checked_on"] is None


def test_guest_entry_serves_a_public_daily_catalog_without_authentication(
    app, monkeypatch
):
    today = date(2026, 12, 4)
    monkeypatch.setattr(entry, "entry_today", lambda: today)
    statements = []

    @sa.event.listens_for(app.state.engine, "before_cursor_execute")
    def record_statement(
        connection, cursor, statement, parameters, context, executemany
    ):
        statements.append(statement)

    with TestClient(app) as client:
        response = client.get("/api/entry/guest")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "public, max-age=300"
        assert "set-cookie" not in response.headers
        guide = response.json()
        assert guide["passport"] == "RU"
        assert {place["id"] for place in guide["countries"]} == {
            "country:TUR",
            "country:USA",
        }
        assert {passport["code"] for passport in guide["passports"]} == {"TR", "US"}
        assert {rule["country_id"] for rule in guide["rules"]} == {
            "country:TUR",
            "country:USA",
        }
        assert len(statements) == 1

        assert client.get("/api/entry/guest").content == response.content
        assert len(statements) == 1
        today += timedelta(days=1)
        assert client.get("/api/entry/guest").status_code == 200
        assert len(statements) == 2

        private_guide = client.get("/api/entry")
        assert private_guide.status_code == 401
        assert private_guide.headers["cache-control"] == "no-store"
        assert client.get("/api/entry/passports").status_code == 401


def test_reference_snapshot_keeps_coverage_and_prefers_verified_rules():
    snapshot = entry.load_reference_snapshot()
    today = date(2026, 12, 4)
    catalog = entry.entry_catalog("RU", today)
    assert len({rule.code for rule in snapshot.rules}) == len(catalog.records) == 201
    assert len([rule for rule in catalog.records.values() if rule.verified]) == 14
    taiwan = catalog.records["country:TWN"]
    assert taiwan.mode == "evisa" and taiwan.verified
    assert catalog.records["country:KOS"].mode == "visa"
    assert catalog.records["country:PSX"].mode == "visa"
    assert catalog.records["country:SDS"].mode == "evisa"
    assert catalog.records["country:RUS"].mode == "domestic"
    assert catalog.records["region:NOR-901"].mode == "free"
    assert catalog.records["region:NOR-901"].verified
    after_taiwan_scheme = entry.entry_catalog("RU", today, date(2027, 7, 7))
    assert "country:TWN" not in after_taiwan_scheme.records
    assert not entry.entry_catalog("TR", today).records


def test_access_and_session_revocation(app):
    with TestClient(app) as client:
        assert client.get("/api/journal").status_code == 401
        assert (
            client.post(
                "/api/auth/login", json={"username": "owner", "password": "wrong"}
            ).status_code
            == 401
        )
        assert log_in(client).status_code == 200
        cookie = client.cookies.get("trip_jinx_session")
        assert client.get("/api/auth/session").json() == {
            "username": "owner",
            "can_manage_accounts": True,
        }
        assert client.post("/api/auth/logout").status_code == 204
        client.cookies.set("trip_jinx_session", cookie)
        assert client.get("/api/journal").status_code == 401


@pytest.mark.parametrize("username", ["owner", "unknown"])
def test_login_limit_follows_username_across_addresses(app, monkeypatch, username):
    now = 100.0
    monkeypatch.setattr(auth, "monotonic", lambda: now)

    for index in range(5):
        with TestClient(app, client=(f"192.0.2.{index + 1}", 5000)) as client:
            response = log_in(client, username, "wrong")
            assert response.status_code == 401
            assert response.json() == {"detail": "Проверь логин и пароль."}

    with TestClient(app, client=("192.0.2.6", 5000)) as client:
        response = log_in(client, username, PASSWORD)
        assert response.status_code == 429
        assert response.headers["Retry-After"] == "300"

        assert log_in(client, "traveler", GUEST_PASSWORD).status_code == 200
        now += 299.5
        response = log_in(client, username, PASSWORD)
        assert response.status_code == 429
        assert response.headers["Retry-After"] == "1"

        now += 0.5
        assert log_in(client, username, PASSWORD).status_code == (
            200 if username == "owner" else 401
        )


def test_login_address_limit_survives_success_and_username_changes(app):
    with TestClient(app) as client:
        for index in range(4):
            assert log_in(client, f"unknown-{index}", "wrong").status_code == 401
        assert log_in(client).status_code == 200
        for index in range(4, 7):
            assert log_in(client, f"unknown-{index}", "wrong").status_code == 401
        assert log_in(client, "traveler", GUEST_PASSWORD).status_code == 429


def test_admin_overview_uses_db_role_and_reports_usage(app):
    now = datetime.now(UTC)
    with Session(app.state.engine) as db:
        owner = db.scalar(sa.select(Account).where(Account.is_admin))
        db.add(
            AssistantConversation(account_id=owner.id, id=str(uuid4()), updated_at=now)
        )
        for when, metrics in (
            (
                now,
                {
                    "elapsed_ms": 1900,
                    "tokens": {
                        "input_tokens": 40,
                        "output_tokens": 20,
                        "total_tokens": 60,
                    },
                    "partial_tokens": True,
                    "tools": [{"name": "find_places", "elapsed_ms": 100}],
                },
            ),
            (now, None),
            (now - timedelta(days=31), None),
        ):
            db.add(
                AssistantTurn(
                    account_id=owner.id,
                    id=str(uuid4()),
                    created_at=when,
                    message="Private journal message",
                    reply={"text": "Private assistant response", "metrics": metrics},
                )
            )
        db.commit()

    endpoint = "/api/admin/overview"
    with TestClient(app) as admin, TestClient(app) as traveler:
        assert admin.get(endpoint).status_code == 401
        assert log_in(traveler, "traveler", GUEST_PASSWORD).status_code == 200
        assert traveler.get(endpoint).status_code == 403
        assert log_in(admin).status_code == 200
        response = admin.get(endpoint)
        assert response.status_code == 200
        assert "Private" not in response.text
        overview = response.json()
        assert overview["accounts_logged_in_30d"] == 2
        assert overview["assistant_chats"] == 1
        assert overview["places"] == {
            "country": 2,
            "region": 1,
            "city": 1,
            "airport": 1,
        }
        assert overview["assistant_30d"] == {
            "replies": 2,
            "timed_replies": 1,
            "average_ms": 1900,
            "input_tokens": 40,
            "output_tokens": 20,
            "replies_with_tokens": 1,
            "partial_token_replies": 1,
            "tool_calls": 1,
        }
        owner_record = next(
            row for row in overview["accounts"] if row["username"] == "owner"
        )
        assert owner_record["active_sessions"] == 1
        assert owner_record["assistant_replies"] == 3
        assert overview["integrations"]["assistant"] is None
        with Session(app.state.engine) as db:
            db.execute(sa.update(Account).values(is_admin=False))
            db.commit()
        assert admin.get(endpoint).status_code == 403
        assert admin.get("/api/accounts").status_code == 403
        assert admin.get("/api/auth/session").json()["can_manage_accounts"] is False


def test_admin_can_read_only_the_selected_accounts_explicit_marks_and_visit_periods(
    app,
):
    endpoint = "/api/admin/marks"
    params = {"username": "traveler"}
    city = "city:NYC"
    airport = "airport:IST"
    own_place = "country:TUR"
    dated_id, undated_id = str(uuid4()), str(uuid4())

    with TestClient(app) as admin, TestClient(app) as traveler:
        assert admin.get(endpoint, params=params).status_code == 401
        assert log_in(traveler, "traveler", GUEST_PASSWORD).status_code == 200
        assert traveler.get(endpoint, params=params).status_code == 403
        assert log_in(admin).status_code == 200

        assert admin.get(endpoint, params=params).json() == []
        assert admin.get(endpoint, params={"username": "missing"}).status_code == 404
        assert admin.put(f"/api/journal/marks/{own_place}").status_code == 204
        assert traveler.put(f"/api/journal/marks/{airport}").status_code == 204
        visit_path = f"/api/journal/places/{city}/visits"
        dated = {"id": dated_id, "date": "2024-05-01", "end_date": "2024-05-03"}
        assert (
            traveler.post(
                visit_path, json={**dated, "note": "Private visit note"}
            ).status_code
            == 201
        )
        assert traveler.post(visit_path, json={"id": undated_id}).status_code == 201

        response = admin.get(endpoint, params=params)
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
        marks = {entry["place"]["id"]: entry for entry in response.json()}
        assert set(marks) == {airport, city}
        assert marks[airport] == {
            "place": {
                "id": airport,
                "name": "Стамбул",
                "name_local": None,
                "kind": "airport",
                "code": "IST",
            },
            "marked": True,
            "visits": [],
        }
        assert marks[city]["marked"] is False
        assert marks[city]["visits"] == [
            dated,
            {"id": undated_id, "date": None, "end_date": None},
        ]
        assert admin.delete(endpoint, params=params).status_code == 405
        assert admin.get("/api/journal").json()["visited_ids"] == [own_place]

        with Session(app.state.engine) as db:
            db.execute(
                sa.update(Account).where(Account.is_admin).values(is_admin=False)
            )
            db.commit()
        assert admin.get(endpoint, params=params).status_code == 403


def test_owner_can_create_accounts_and_track_successful_logins(app):
    endpoint = "/api/accounts"
    credentials = {"username": "new-traveler", "password": GUEST_PASSWORD}
    with TestClient(app) as owner, TestClient(app) as traveler:
        assert owner.get(endpoint).status_code == 401
        assert owner.post(endpoint, json=credentials).status_code == 401
        assert log_in(traveler, "traveler", GUEST_PASSWORD).status_code == 200
        assert traveler.get(endpoint).status_code == 403
        assert traveler.post(endpoint, json=credentials).status_code == 403

        assert log_in(owner).json() == {
            "username": "owner",
            "can_manage_accounts": True,
        }
        assert (
            owner.post(endpoint, json={**credentials, "username": " bad"}).status_code
            == 422
        )
        assert (
            owner.post(endpoint, json={**credentials, "password": "short"}).status_code
            == 422
        )
        assert (
            owner.post(
                endpoint, json=credentials, headers={"Origin": "https://elsewhere.test"}
            ).status_code
            == 403
        )
        response = owner.post(endpoint, json=credentials)
        assert response.status_code == 201
        created = response.json()
        assert set(created) == {"username", "created_at", "last_login_at"}
        assert created["username"] == credentials["username"]
        assert datetime.fromisoformat(created["created_at"]).tzinfo == UTC
        assert created["last_login_at"] is None
        assert owner.post(endpoint, json=credentials).status_code == 409

        assert log_in(traveler, credentials["username"], "wrong").status_code == 401
        assert created in owner.get(endpoint).json()
        assert (
            log_in(traveler, credentials["username"], GUEST_PASSWORD).status_code == 200
        )
        assert traveler.get("/api/journal").json()["entries"] == []
        assert traveler.post("/api/auth/logout").status_code == 204
        (updated,) = [
            row
            for row in owner.get(endpoint).json()
            if row["username"] == created["username"]
        ]
        assert updated["created_at"] == created["created_at"]
        assert datetime.fromisoformat(
            updated["last_login_at"]
        ) >= datetime.fromisoformat(created["created_at"])


def test_owner_can_page_through_visit_and_trip_activity(app):
    endpoint = "/api/accounts/activity"
    visit_id = str(uuid4())
    visit_path = "/api/journal/places/city:NYC/visits"
    with TestClient(app) as owner, TestClient(app) as traveler:
        assert owner.get(endpoint).status_code == 401
        assert log_in(traveler, "traveler", GUEST_PASSWORD).status_code == 200
        assert traveler.get(endpoint).status_code == 403
        assert log_in(owner).status_code == 200
        assert owner.get(endpoint).json() == {"events": [], "next_before": None}

        start = datetime.now(UTC)
        visit = {"id": visit_id, "date": "2024"}
        assert traveler.post(visit_path, json=visit).status_code == 201
        assert traveler.post(visit_path, json=visit).status_code == 201
        assert (
            traveler.post(
                "/api/journal/places/country:TUR/visits", json=visit
            ).status_code
            == 409
        )
        assert traveler.delete(f"/api/journal/visits/{visit_id}").status_code == 204
        assert (
            traveler.post(
                "/api/trips", json={"title": "Личная поездка", "status": "planned"}
            ).status_code
            == 201
        )

        latest = owner.get(endpoint, params={"limit": 1}).json()
        (trip_event,) = latest["events"]
        assert latest["next_before"] == trip_event["id"]
        assert trip_event["action"] == "trip_created"

        earlier = owner.get(
            endpoint, params={"limit": 1, "before": latest["next_before"]}
        ).json()
        (visit_event,) = earlier["events"]
        assert earlier["next_before"] is None
        assert visit_event["action"] == "visit_added"
        for event in (visit_event, trip_event):
            assert set(event) == {"id", "username", "action", "occurred_at"}
            assert event["username"] == "traveler"
            assert (
                start
                <= datetime.fromisoformat(event["occurred_at"])
                <= datetime.now(UTC)
            )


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


def test_visit_period_and_note_can_be_saved_and_changed_independently(app):
    with TestClient(app) as client:
        assert log_in(client).status_code == 200
        url = "/api/journal/places/country:TUR/visits"
        visit_id = str(uuid4())
        payload = {
            "id": visit_id,
            "date": "2024-12-30",
            "end_date": "2025-01-03",
            "note": "  Новогодние каникулы  ",
        }
        saved = client.post(url, json=payload)
        assert saved.status_code == 201
        expected = {**payload, "note": "Новогодние каникулы"}
        assert saved.json() == expected
        assert client.post(url, json={**payload, "note": "Повтор"}).json() == expected
        assert client.get("/api/journal").json()["entries"][0]["visits"] == [expected]

        visit_url = f"/api/journal/visits/{visit_id}"
        assert client.patch(visit_url, json={"note": " "}).json() == {
            **expected,
            "note": None,
        }
        assert client.patch(visit_url, json={"date": "2025-01-04"}).status_code == 422
        assert client.patch(
            visit_url, json={"date": None, "end_date": None}
        ).json() == {
            "id": visit_id,
            "date": None,
            "end_date": None,
            "note": None,
        }


@pytest.mark.parametrize(
    "fields",
    [
        {"end_date": "2024-06-05"},
        {"date": "2024-06", "end_date": "2024-06-05"},
        {"date": "2024-06-04", "end_date": "2024-06"},
        {"date": "2024-06-05", "end_date": "2024-06-04"},
        {"date": "2024-06-05", "end_date": "2024-06-31"},
        {"note": "x" * 501},
    ],
)
def test_rejects_invalid_visit_details(app, fields):
    with TestClient(app) as client:
        assert log_in(client).status_code == 200
        saved = client.post(
            "/api/journal/places/country:TUR/visits",
            json={"id": str(uuid4()), **fields},
        )
        assert saved.status_code == 422
        assert client.get("/api/journal").json()["entries"] == []


def test_mutations_reject_other_origins(app):
    with TestClient(app) as client:
        assert log_in(client).status_code == 200
        result = client.put(
            "/api/journal/marks/city:NYC", headers={"Origin": "https://example.org"}
        )
        assert result.status_code == 403
        assert client.get("/api/journal").json()["entries"] == []


def assistant_events(response):
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    return [
        json.loads(line.removeprefix("data: "))
        for line in response.text.splitlines()
        if line.startswith("data: ")
    ]


def test_assistant_requires_account_and_configured_provider(app):
    client = TestClient(app)
    message = {"id": str(uuid4()), "message": "Спланируй поездку"}
    assert client.get("/api/assistant").status_code == 401
    assert client.post("/api/assistant", json=message).status_code == 401
    assert log_in(client).status_code == 200
    assert client.get("/api/assistant").json() == {
        "enabled": False,
        "turns": [],
        "has_older": False,
    }
    assert client.post("/api/assistant", json=message).status_code == 503


def test_assistant_runs_tools_and_persists_only_complete_account_turns(
    app, flight_catalog, monkeypatch
):
    app.state.settings = replace(
        app.state.settings,
        openai_api_key="test-key",
        openai_model="test-model",
        geoapify_api_key="test-drive-key",
    )
    requests = []
    departure = date.today() + timedelta(days=14)
    reply = "Собрал маршрут. Перелёт можно проверить в Aviasales."
    next_day = departure + timedelta(days=1)
    timed_leg = {
        "mode": "flight",
        "origin": "Нью-Йорк",
        "destination": "Лондон",
        "departure_airport": "JFK",
        "arrival_airport": "LHR",
        "departure_on": departure.isoformat(),
        "departure_at": f"{departure}T09:00:00-05:00",
        "arrival_at": f"{departure}T21:00:00+00:00",
        "source_url": "https://www.aviasales.ru/",
        "schedule_on_date": True,
        "detail": "Первый рейс.",
    }
    connection = {
        **timed_leg,
        "origin": "Лондон",
        "destination": "Стамбул",
        "departure_airport": "STN",
        "arrival_airport": "IST",
        "departure_on": next_day.isoformat(),
        "departure_at": f"{next_day}T08:00:00+00:00",
        "arrival_at": f"{next_day}T15:00:00+03:00",
        "detail": "Пересадка на следующий день.",
    }

    def road_response(url, *, timeout):
        params = parse_qs(urlsplit(url).query)
        assert params["waypoints"] == ["41.010000,28.950000|40.900000,29.310000"]
        assert params["mode"] == ["drive"]
        assert params["apiKey"] == ["test-drive-key"]
        assert timeout == 4
        return BytesIO(
            b'{"results":[{"distance":49000,"time":3000,"country_code":["tr"]}]}'
        )

    monkeypatch.setattr(road_routes, "urlopen", road_response)

    def call(name, arguments):
        return {
            "id": "fc_" + name,
            "call_id": "call_" + name,
            "type": "function_call",
            "name": name,
            "arguments": json.dumps(arguments),
            "status": "completed",
        }

    def mock_responses(request):
        assert request.url.path == "/v1/responses"
        body = json.loads(request.content)
        assert not body["store"]
        requests.append(body)
        if len(requests) == 1:
            assert body["model"] == "test-model"
            assert any(tool["type"] == "web_search" for tool in body["tools"])
            tools_json = json.dumps(body["tools"])
            assert "minLength" not in tools_json and "maxLength" not in tools_json
            context = json.loads(body["input"][-1]["content"])
            assert context["выбрано_на_карте"]["id"] == "city:IST"
            assert context["сообщение"] == "Хочу в Стамбул"
            output = [
                call(
                    "find_flights",
                    {
                        "origin_iata": "JFK",
                        "destination_id": None,
                        "departure": departure.isoformat(),
                        "return_on": None,
                        "adults": 2,
                    },
                ),
                call(
                    "show_route_options",
                    {
                        "options": [
                            {
                                "title": "С пересадкой в Лондоне",
                                "directions": [{"legs": [timed_leg, connection]}],
                            },
                            {
                                "title": "Рейс и поезд",
                                "directions": [
                                    {
                                        "legs": [
                                            timed_leg,
                                            {
                                                **connection,
                                                "mode": "train",
                                                "source_url": "https://unverified.example/train",
                                            },
                                        ]
                                    }
                                ],
                            },
                        ]
                    },
                ),
                call(
                    "show_itinerary",
                    {
                        "title": "Стамбул на выходные",
                        "days": [
                            {
                                "title": "Прогулка",
                                "stops": [
                                    {
                                        "name": "Стамбул",
                                        "detail": "Оставь время на прогулку.",
                                        "place_id": "city:IST",
                                        "transfers": [
                                            {
                                                "mode": "flight",
                                                "origin": "Нью-Йорк",
                                                "origin_id": "airport:JFK",
                                                "destination": "Аэропорт Стамбул",
                                                "destination_id": "airport:IST",
                                                "detail": "Сверь рейсы на выбранную дату.",
                                                "departure_on": departure.isoformat(),
                                                "source_url": "https://www.aviasales.ru/",
                                            },
                                            {
                                                "mode": "train",
                                                "origin": "Аэропорт Стамбул",
                                                "destination": "Стамбул",
                                                "origin_id": "airport:IST",
                                                "destination_id": "city:IST",
                                                "detail": "Уточни поезд до центра.",
                                                "departure_on": departure.isoformat(),
                                                "source_url": "https://unverified.example/train",
                                                "schedule_on_date": True,
                                            },
                                        ],
                                    },
                                    {
                                        "name": "Вечерняя прогулка",
                                        "detail": "Выбери район рядом с отелем.",
                                        "place_id": "city:unknown",
                                        "transfers": [
                                            {
                                                "mode": "car",
                                                "origin": "Стамбул",
                                                "destination": "Сабиха Гёкчен",
                                                "origin_id": "city:IST",
                                                "destination_id": "airport:SAW",
                                                "detail": "Поезжай на автомобиле.",
                                            }
                                        ],
                                    },
                                ],
                            }
                        ],
                    },
                ),
            ]
        elif len(requests) == 2:
            flight = next(
                json.loads(item["output"])
                for item in body["input"]
                if item.get("call_id") == "call_find_flights"
                and item["type"] == "function_call_output"
            )
            assert flight["results"]["status"] == "unconfigured"
            assert flight["adults"] == 2
            assert flight["results"]["alternatives"][0]["url"] == (
                f"https://www.aviasales.ru/search/JFK{departure:%d%m}IST2"
            )
            output = [
                {
                    "type": "message",
                    "id": "msg_fixture",
                    "role": "assistant",
                    "status": "completed",
                    "content": [
                        {
                            "type": "output_text",
                            "text": reply,
                            "annotations": [
                                {
                                    "type": "url_citation",
                                    "url": "https://www.aviasales.ru/",
                                    "title": "Aviasales",
                                    "start_index": 17,
                                    "end_index": len(reply),
                                }
                            ],
                        }
                    ],
                }
            ]
        else:
            assert body["input"][-2]["role"] == "assistant"
            assert "Стамбул на выходные" in body["input"][-2]["content"]
            return httpx.Response(503, json={"error": {"message": "Unavailable"}})

        event = {
            "type": "response.completed",
            "response": {
                "id": f"resp_{len(requests)}",
                "status": "completed",
                "output": output,
                "object": "response",
            },
        }
        return httpx.Response(
            200,
            text="data: " + json.dumps(event) + "\n\n",
            headers={"content-type": "text/event-stream"},
        )

    def model_client(**kwargs):
        return AsyncOpenAI(
            http_client=httpx.AsyncClient(
                transport=httpx.MockTransport(mock_responses)
            ),
            **kwargs,
        )

    monkeypatch.setattr(assistant, "AsyncOpenAI", model_client)
    owner = TestClient(app)
    assert log_in(owner).status_code == 200
    message = {
        "id": str(uuid4()),
        "message": "Хочу в Стамбул",
        "place_id": "city:IST",
    }
    events = assistant_events(owner.post("/api/assistant", json=message))
    assert {item["text"] for item in events if item["type"] == "status"} >= {
        "Проверяю перелёты в Aviasales…",
        "Сравниваю варианты дороги…",
        "Собираю маршрут…",
    }
    assert events[-1]["type"] == "done"
    assert not any(item["type"] == "metrics" for item in events)
    turn = events[-1]["turn"]
    assert turn["place"]["id"] == "city:IST"
    assert turn["reply"]["text"] == reply
    assert turn["reply"]["citations"][0]["url"] == "https://www.aviasales.ru/"
    stops = turn["reply"]["itinerary"]["days"][0]["stops"]
    assert [stop["place_id"] for stop in stops] == ["city:IST", None]
    flight, train = stops[0]["transfers"]
    assert (
        flight["crosses_border"] and flight["source_url"] == "https://www.aviasales.ru/"
    )
    assert train["mode"] == "train" and train["source_url"] is None
    assert train["schedule_on_date"] is False
    drive = stops[1]["transfers"][0]
    assert drive["road"]["distance"] == 49000 and drive["road"]["time"] == 3000
    assert parse_qs(urlsplit(drive["road_url"]).query)["travelmode"] == ["driving"]
    trip = owner.put(f"/api/trips/from-assistant/{turn['id']}").json()
    assert (
        owner.get(f"/api/trips/{trip['id']}/itinerary").json()
        == turn["reply"]["itinerary"]
    )
    confirmed, partial = turn["reply"]["route_options"]
    assert confirmed["directions"][0]["timing"] == {
        "minutes": 1320,
        "overnight_connection": True,
        "airport_change": True,
        "needs_check": False,
    }
    assert partial["directions"][0]["timing"]["minutes"] is None
    assert partial["directions"][0]["timing"]["needs_check"]
    assert partial["directions"][0]["legs"][1]["departure_at"] is None
    save_route = f"/api/trips/from-assistant/{turn['id']}"
    first = owner.put(save_route, params={"option": 1}).json()
    second = owner.put(save_route, params={"option": 2}).json()
    assert first["id"] != second["id"] != trip["id"]
    assert first["route_option"] == 1 and second["route_option"] == 2
    assert owner.put(save_route, params={"option": 1}).json() == first
    assert owner.put(save_route, params={"option": 3}).status_code == 404
    assert owner.get(f"/api/trips/{first['id']}/route").json() == confirmed
    assert owner.get(f"/api/trips/{second['id']}/route").json() == partial
    assert assistant_events(owner.post("/api/assistant", json=message)) == [events[-1]]
    assert len(requests) == 2

    failed = {"id": str(uuid4()), "message": "Проверь другой день"}
    assert (
        assistant_events(owner.post("/api/assistant", json=failed))[-1]["type"]
        == "error"
    )
    assert len(requests) == 3
    assert owner.get("/api/assistant").json() == {
        "enabled": True,
        "turns": [turn],
        "has_older": False,
    }

    guest = TestClient(app)
    assert log_in(guest, "traveler", GUEST_PASSWORD).status_code == 200
    assert guest.put(save_route, params={"option": 1}).status_code == 404
    assert guest.get(f"/api/trips/{first['id']}/route").status_code == 404
    assert guest.get("/api/assistant").json() == {
        "enabled": True,
        "turns": [],
        "has_older": False,
    }


def test_selectel_streams_tools_and_searches_only_on_demand(
    app, flight_catalog, monkeypatch
):
    app.state.settings = replace(
        app.state.settings,
        selectel_api_key="test-selectel",
        openai_api_key="other-key",
        browser_socket="fixture.sock",
    )
    departure = (date.today() + timedelta(days=14)).isoformat()
    query = "Стамбул официальный туристический портал"
    transcript = []

    def fixture_page(socket_path, url):
        assert socket_path == "fixture.sock"
        assert url == "https://visit.istanbul/museums"
        return {"url": url, "title": "Museums", "text": "Я прочитал страницу."}

    monkeypatch.setattr(assistant_tools, "read_public_page", fixture_page)

    def function_part(index, name, arguments, call_id):
        return {
            "index": index,
            "id": call_id,
            "type": "function",
            "function": {"name": name, "arguments": arguments},
        }

    def stream(*choices):
        usage = {"prompt_tokens": 12, "completion_tokens": 3, "total_tokens": 15}
        return httpx.Response(
            200,
            text="".join(
                "data: " + json.dumps({"choices": [{"index": 0, **choice}]}) + "\n\n"
                for choice in choices
            )
            + "data: "
            + json.dumps({"choices": [], "usage": usage})
            + "\n\n"
            + "data: [DONE]\n\n",
            headers={"content-type": "text/event-stream"},
        )

    def mock_selectel(request):
        assert request.url == "https://api.selectel.ru/aig/v1/chat/completions"
        assert request.headers["Authorization"] == "Bearer test-selectel"
        body = json.loads(request.content)
        assert body["model"] == "deepseek/deepseek-v4.1-flash-1017"
        assert body["reasoning_effort"] == "off"
        if body.get("stream"):
            assert body["stream_options"] == {"include_usage": True}
        transcript.append(body)
        if len(transcript) == 1:
            assert body["stream"] is True and "plugins" not in body
            assert {tool["function"]["name"] for tool in body["tools"]} >= {
                "find_flights",
                "show_itinerary",
                "search_web",
                "read_page",
            }
            assert (
                json.loads(body["messages"][-1]["content"])["выбрано_на_карте"]["id"]
                == "city:IST"
            )
            flights = json.dumps(
                {
                    "origin_iata": "JFK",
                    "destination_id": None,
                    "departure": departure,
                    "return_on": None,
                    "adults": 1,
                }
            )
            return stream(
                {
                    "delta": {
                        "tool_calls": [
                            function_part(
                                0, "find_flights", flights[:18], "call_flights"
                            ),
                            function_part(
                                1,
                                "search_web",
                                json.dumps({"query": query}),
                                "call_web",
                            ),
                            function_part(
                                2,
                                "read_page",
                                json.dumps({"url": "https://visit.istanbul/museums"}),
                                "call_page",
                            ),
                        ]
                    }
                },
                {
                    "delta": {
                        "tool_calls": [
                            {"index": 0, "function": {"arguments": flights[18:]}}
                        ]
                    }
                },
                {"delta": {}, "finish_reason": "tool_calls"},
            )
        if len(transcript) == 2:
            assert body["plugins"] == [{"id": "web", "max_results": 2}]
            assert body["messages"][-1]["content"] == query
            return httpx.Response(
                200,
                json={
                    "usage": {
                        "prompt_tokens": 24,
                        "completion_tokens": 4,
                        "total_tokens": 28,
                    },
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "Туристический портал города.",
                                "annotations": [
                                    {
                                        "type": "url_citation",
                                        "url_citation": {
                                            "url": "https://visit.istanbul/",
                                            "title": "Visit Istanbul",
                                            "start_index": 0,
                                            "end_index": 28,
                                        },
                                    }
                                ],
                            }
                        }
                    ],
                },
            )
        assert len(transcript) == 3 and "plugins" not in body
        flight, web, page = body["messages"][-3:]
        assert page["tool_call_id"] == "call_page"
        assert json.loads(page["content"])["text"] == "Я прочитал страницу."
        assert flight["tool_call_id"] == "call_flights"
        assert json.loads(flight["content"])["results"]["status"] == "unconfigured"
        assert web["tool_call_id"] == "call_web"
        assert (
            json.loads(web["content"])["sources"][0]["url"] == "https://visit.istanbul/"
        )
        return stream(
            {"delta": {"content": "Перелёты и источники готовы."}},
            {"delta": {}, "finish_reason": "stop"},
        )

    def model_client(**kwargs):
        return AsyncOpenAI(
            http_client=httpx.AsyncClient(transport=httpx.MockTransport(mock_selectel)),
            **kwargs,
        )

    monkeypatch.setattr(assistant, "AsyncOpenAI", model_client)
    client = TestClient(app)
    assert log_in(client).status_code == 200
    assert client.get("/api/assistant").json()["enabled"] is True
    events = assistant_events(
        client.post(
            "/api/assistant",
            json={
                "id": str(uuid4()),
                "message": "Найди рейс и официальный сайт города.",
                "place_id": "city:IST",
                "stream_metrics": True,
            },
        )
    )
    assert any(event["type"] == "delta" for event in events)
    reply = events[-1]["turn"]["reply"]
    assert reply["text"] == "Перелёты и источники готовы."
    metrics = reply["metrics"]
    assert metrics["tokens"] == {
        "input_tokens": 48,
        "output_tokens": 10,
        "total_tokens": 58,
    }
    assert not metrics["partial_tokens"]
    assert [tool["name"] for tool in metrics["tools"]] == [
        "find_flights",
        "search_web",
        "read_page",
    ]
    assert all(tool["elapsed_ms"] is not None for tool in metrics["tools"])
    assert any(
        item["type"] == "metrics"
        and any(tool["elapsed_ms"] is None for tool in item["metrics"]["tools"])
        for item in events
    )
    assert reply["flights"][0]["origin"] == "JFK"
    assert reply["citations"] == [
        {"title": "Visit Istanbul", "url": "https://visit.istanbul/", "end": None},
        {"title": "Museums", "url": "https://visit.istanbul/museums", "end": None},
    ]


def test_trip_supporter_reads_current_plan_and_adds_to_the_same_trip(app, monkeypatch):
    app.state.settings = replace(app.state.settings, openai_api_key="test-key")
    contexts = []

    async def generate(_tools, messages, finish, _metrics):
        contexts.append(json.loads(messages[-1]["content"]))
        itinerary = assistant_tools.Itinerary.model_validate(
            {
                "title": "План в поездку",
                "days": [
                    {
                        "title": "Первый день",
                        "stops": [
                            {"name": "Площадь", "detail": "Прогулка", "place_id": None},
                        ],
                    }
                ],
            }
        )
        turn = await finish(assistant.Reply(text="План готов.", itinerary=itinerary))
        yield assistant.event("done", turn=turn.model_dump(mode="json"))

    monkeypatch.setattr(assistant, "generate", generate)
    with TestClient(app) as owner, TestClient(app) as guest:
        assert log_in(owner).status_code == 200
        assert log_in(guest, "traveler", GUEST_PASSWORD).status_code == 200
        trips = []
        for title in ("Поездка в Стамбул", "Другая поездка"):
            trips.append(
                owner.post(
                    "/api/trips",
                    json={
                        "title": title,
                        "status": "planned",
                        "start_on": "2027-01-21",
                    },
                ).json()["id"]
            )
        trip_id, other_trip = trips
        endpoint = f"/api/trips/{trip_id}"
        plan = endpoint + "/workspace"
        chat_path = f"/api/assistant/conversations/trip/{trip_id}"
        initial = owner.patch(
            plan,
            json={
                "revision": 0,
                "action": "save",
                "item": {
                    "kind": "flight",
                    "title": "Утренний рейс",
                    "origin": "Нью-Йорк",
                    "destination": "Стамбул",
                    "place_id": "airport:IST",
                    "start_at": "2027-01-21T09:00:00-05:00",
                    "detail": "Личная заметка",
                },
            },
        ).json()
        item_id = initial["items"][0]["id"]
        owner.patch(
            plan,
            json={
                "revision": 1,
                "action": "booking",
                "item_id": item_id,
                "booking": {"reference": "PRIVATE-CODE"},
            },
        ).raise_for_status()
        assert guest.put(chat_path).status_code == 404
        chat = owner.put(chat_path).json()
        assert chat["title"] == "Поездка в Стамбул"
        assert owner.put(chat_path).json() == chat
        assert owner.get("/api/assistant/conversations").json() == [
            {"id": None, "title": "Основной чат"}
        ]
        chat_query = {"conversation_id": chat["id"]}
        assert guest.get("/api/assistant", params=chat_query).status_code == 404

        message = {"id": str(uuid4()), "message": "Что с моей поездкой?", **chat_query}
        answer = assistant_events(owner.post("/api/assistant", json=message))[-1][
            "turn"
        ]
        context = contexts[-1]["открытая_поездка"]
        assert context["начало"] == "2027-01-21"
        assert context["участки"][0]["title"] == "Утренний рейс"
        assert context["участки"][0]["start_at"].endswith("-05:00")
        assert "PRIVATE-CODE" not in str(context) and "Личная заметка" not in str(
            context
        )
        addition = {"revision": 2, "action": "add_plan", "turn_id": answer["id"]}
        assert (
            owner.patch(
                f"/api/trips/{other_trip}/workspace", json={**addition, "revision": 0}
            ).status_code
            == 404
        )
        updated = owner.patch(plan, json=addition).json()
        assert [item["title"] for item in updated["items"]] == [
            "Утренний рейс",
            "Площадь",
        ]
        assert owner.patch(plan, json={**addition, "revision": 3}).json() == updated
        assert len(owner.get("/api/trips").json()) == 2

        owner.post(
            "/api/assistant", json={**message, "id": str(uuid4())}
        ).raise_for_status()
        assert [
            item["title"] for item in contexts[-1]["открытая_поездка"]["участки"]
        ] == [
            "Утренний рейс",
            "Площадь",
        ]
        assert owner.get("/api/assistant").json()["turns"] == []

        owner.put(
            endpoint + "/members", json={"username": "traveler", "role": "viewer"}
        ).raise_for_status()
        guest_chat = guest.put(chat_path).json()
        assert guest_chat["id"] != chat["id"]
        assert (
            guest.get(
                "/api/assistant", params={"conversation_id": guest_chat["id"]}
            ).json()["turns"]
            == []
        )
        owner.delete(endpoint + "/members/traveler").raise_for_status()
        assert (
            guest.get(
                "/api/assistant", params={"conversation_id": guest_chat["id"]}
            ).status_code
            == 404
        )


def test_selectel_finishes_after_tool_round_limit(app, monkeypatch):
    app.state.settings = replace(app.state.settings, selectel_api_key="test-selectel")
    requests = []

    def mock_selectel(request):
        body = json.loads(request.content)
        requests.append(body)
        if "tools" in body:
            delta = {
                "tool_calls": [
                    {
                        "index": 0,
                        "id": f"lookup_{len(requests)}",
                        "type": "function",
                        "function": {
                            "name": "find_places",
                            "arguments": json.dumps(
                                {
                                    "query": "Турция",
                                    "kind": "country",
                                    "country_id": None,
                                }
                            ),
                        },
                    }
                ]
            }
            finish_reason = "tool_calls"
        else:
            tool_results = [m for m in body["messages"] if m["role"] == "tool"]
            assert len(tool_results) == 7
            assert json.loads(tool_results[-1]["content"])["places"][0]["id"] == (
                "country:TUR"
            )
            delta = {"content": "Вот черновик маршрута по Турции."}
            finish_reason = "stop"

        chunk = {
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}]
        }
        return httpx.Response(
            200,
            text=f"data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n",
            headers={"content-type": "text/event-stream"},
        )

    def model_client(**kwargs):
        return AsyncOpenAI(
            http_client=httpx.AsyncClient(transport=httpx.MockTransport(mock_selectel)),
            **kwargs,
        )

    monkeypatch.setattr(assistant, "AsyncOpenAI", model_client)
    client = TestClient(app)
    assert log_in(client).status_code == 200
    response = client.post(
        "/api/assistant",
        json={"id": str(uuid4()), "message": "Спланируй поездку в Турцию."},
    )
    events = assistant_events(response)

    assert len(requests) == 8
    assert events[-1]["type"] == "done"
    assert events[-1]["turn"]["reply"]["text"] == "Вот черновик маршрута по Турции."
    assert client.get("/api/assistant").json()["turns"] == [events[-1]["turn"]]


def test_conversations_keep_context_and_history_separate(app, monkeypatch):
    app.state.settings = replace(app.state.settings, selectel_api_key="fake")
    monkeypatch.setattr(assistant, "HISTORY_LIMIT", 1)
    requests = []

    async def answer(_tools, messages, finish, _metrics):
        requests.append(messages)
        turn = await finish(assistant.Reply(text="План готов."))
        yield assistant.event("done", turn=turn.model_dump(mode="json"))

    monkeypatch.setattr(assistant, "generate", answer)
    owner = TestClient(app)
    assert owner.get("/api/assistant/conversations").status_code == 401
    assert log_in(owner).status_code == 200
    chat_path = "/api/assistant"
    sessions = chat_path + "/conversations"
    created = owner.post(sessions)
    assert created.status_code == 201
    chat = created.json()["id"]
    legacy = {"id": str(uuid4()), "message": "Острова в основном чате"}
    first = {
        "id": str(uuid4()),
        "message": "Выходные в Стамбуле",
        "conversation_id": chat,
    }
    second = {"id": str(uuid4()), "message": "Добавь паром", "conversation_id": chat}

    for submission in (legacy, first, second):
        assert (
            assistant_events(owner.post(chat_path, json=submission))[-1]["type"]
            == "done"
        )
    assert [message["content"] for message in requests[1]] == [first["message"]]
    assert [message["content"] for message in requests[2]] == [
        first["message"],
        "План готов.",
        second["message"],
    ]
    assert owner.get(sessions).json() == [
        {"id": chat, "title": first["message"]},
        {"id": None, "title": "Основной чат"},
    ]
    history = owner.get(chat_path, params={"conversation_id": chat}).json()
    assert history["has_older"] and [turn["id"] for turn in history["turns"]] == [
        second["id"]
    ]
    older = owner.get(
        chat_path, params={"conversation_id": chat, "before": second["id"]}
    ).json()
    assert not older["has_older"] and [turn["id"] for turn in older["turns"]] == [
        first["id"]
    ]
    assert owner.get(chat_path).json()["turns"][0]["id"] == legacy["id"]
    assert (
        owner.get(
            chat_path, params={"conversation_id": chat, "before": legacy["id"]}
        ).status_code
        == 404
    )
    assert (
        owner.post(chat_path, json={**legacy, "conversation_id": chat}).status_code
        == 409
    )
    assert (
        assistant_events(owner.post(chat_path, json=first))[-1]["turn"]["id"]
        == first["id"]
    )
    assert len(requests) == 3

    guest = TestClient(app)
    assert log_in(guest, "traveler", GUEST_PASSWORD).status_code == 200
    assert guest.get(sessions).json() == [{"id": None, "title": "Основной чат"}]
    assert guest.get(chat_path, params={"conversation_id": chat}).status_code == 404
    assert guest.post(chat_path, json=first).status_code == 404


def test_assistant_keeps_multiple_context_places_in_message_history(
    app, flight_catalog, monkeypatch
):
    app.state.settings = replace(app.state.settings, selectel_api_key="fake")
    requests = []

    async def answer(tools, messages, finish, _metrics):
        requests.append((tools.place, messages))
        turn = await finish(assistant.Reply(text="План готов."))
        yield assistant.event("done", turn=turn.model_dump(mode="json"))

    monkeypatch.setattr(assistant, "generate", answer)
    with Session(app.state.engine) as db:
        owner_id = db.scalar(sa.select(Account.id).where(Account.username == "owner"))
        legacy_place = assistant.PlaceInfo.model_validate(db.get(Place, "city:NYC"))
        db.add(
            AssistantTurn(
                account_id=owner_id,
                id=str(uuid4()),
                message="Старое сообщение",
                created_at=datetime.now(UTC) - timedelta(days=1),
                place=legacy_place.model_dump(mode="json"),
                reply=assistant.Reply(text="Ответ").model_dump(mode="json"),
            )
        )
        db.commit()

    client = TestClient(app)
    assert log_in(client).status_code == 200
    path = "/api/assistant"
    ids = ["city:IST", "city:NYC"]
    submission = {
        "id": str(uuid4()),
        "message": "Сравни города",
        "place_ids": [*ids, ids[0]],
    }

    assert (
        client.post(path, json={**submission, "place_ids": ["unknown"]}).status_code
        == 404
    )
    assert (
        client.post(path, json={**submission, "place_ids": ids * 6}).status_code == 422
    )
    done = assistant_events(client.post(path, json=submission))[-1]
    assert done["type"] == "done"
    assert [place["id"] for place in done["turn"]["places"]] == ids
    assert done["turn"]["place"]["id"] == ids[0]
    assert assistant_events(client.post(path, json=submission)) == [done]

    follow_up = {"id": str(uuid4()), "message": "С чего начать?", "place_ids": []}
    assert (
        assistant_events(client.post(path, json=follow_up))[-1]["turn"]["places"] == []
    )
    assert len(requests) == 2
    assert requests[0][0] is None
    for messages in (requests[0][1], requests[1][1]):
        assert json.loads(messages[0]["content"])["выбрано_на_карте"]["id"] == ids[1]
        assert [
            place["id"]
            for place in json.loads(messages[2]["content"])["выбрано_на_карте"]
        ] == ids

    old, saved, latest = client.get(path).json()["turns"]
    assert old["places"] == [old["place"]]
    assert saved == done["turn"]
    assert latest["places"] == [] and latest["place"] is None


def test_travel_profile_is_private_and_passed_to_the_assistant(app, monkeypatch):
    app.state.settings = replace(app.state.settings, selectel_api_key="fake")
    requests = []
    visa_checks = []

    async def answer(tools, messages, finish, _metrics):
        requests.append(messages[-1]["content"])
        visa_checks.append(
            tools.execute(
                "check_entry_rules",
                '{"destination_id":"country:USA","passport_country":null,"arrival_on":null}',
            )
        )
        turn = await finish(assistant.Reply(text="Хорошо."))
        yield assistant.event("done", turn=turn.model_dump(mode="json"))

    monkeypatch.setattr(assistant, "generate", answer)
    owner = TestClient(app)
    profile_path = "/api/profile"
    assert owner.get(profile_path).status_code == 401
    assert log_in(owner).status_code == 200
    saved = owner.put(
        profile_path,
        json={
            "display_name": "  Алекс ",
            "home_city": "Казань",
            "travel_preferences": "Пешие маршруты",
            "passport_country": " tr ",
        },
    )
    profile = {
        "display_name": "Алекс",
        "home_city": "Казань",
        "travel_preferences": "Пешие маршруты",
        "passport_country": "TR",
    }
    assert saved.status_code == 200 and saved.json() == profile
    assert owner.get(profile_path).json() == profile
    assert owner.put(profile_path, json={"home_city": "x" * 121}).status_code == 422
    assert owner.put(profile_path, json={"passport_country": "ZZ"}).status_code == 422
    assert owner.get("/api/entry").json()["passport"] == "TR"
    assert owner.get("/api/entry", params={"passport": "RU"}).json()["passport"] == "RU"
    options = owner.get("/api/entry/passports").json()
    assert {"code": "TR", "name": "Турция"} in options

    visitor = TestClient(app)
    assert log_in(visitor, "traveler", GUEST_PASSWORD).status_code == 200
    assert visitor.get(profile_path).json() == dict.fromkeys(profile)
    for client in (owner, visitor):
        response = client.post(
            "/api/assistant", json={"id": str(uuid4()), "message": "Спланируй поездку"}
        )
        assert assistant_events(response)[-1]["type"] == "done"
    assert json.loads(requests[0])["профиль_путешественника"] == profile
    assert requests[1] == "Спланируй поездку"
    assert (
        visa_checks[0]["status"] == "unknown"
        and visa_checks[0]["passport_country"] == "TR"
    )
    assert visa_checks[1] == {"status": "passport_required"}
    old_client_profile = owner.put(profile_path, json={"home_city": " "}).json()
    assert old_client_profile == {**dict.fromkeys(profile), "passport_country": "TR"}
    assert owner.put(
        profile_path, json={"passport_country": None}
    ).json() == dict.fromkeys(profile)


def test_itinerary_photos_use_raster_credits_and_are_private(app, monkeypatch):
    def public_data(host, action="query", **parameters):
        if host == "en.wikipedia.org":
            assert parameters["titles"] == "Taipei 101"
            return {
                "query": {
                    "pages": [
                        {
                            "pageimage": "Taipei_101_logo.svg",
                            "pageprops": {"wikibase_item": "Q83101"},
                        }
                    ]
                }
            }
        if host == "www.wikidata.org":
            assert action == "wbgetclaims" and parameters["property"] == "P18"
            return {
                "claims": {
                    "P18": [
                        {
                            "rank": "preferred",
                            "mainsnak": {"datavalue": {"value": "Taipei 101.jpg"}},
                        }
                    ]
                }
            }
        assert host == "commons.wikimedia.org"
        assert parameters["titles"] == "File:Taipei 101.jpg"
        return {
            "query": {
                "pages": [
                    {
                        "imageinfo": [
                            {
                                "mime": "image/jpeg",
                                "thumburl": "https://thumb.wikimedia.org/wikipedia/commons/thumb/Taipei_101.jpg",
                                "descriptionurl": "https://commons.wikimedia.org/wiki/File:Taipei_101.jpg",
                                "extmetadata": {
                                    "Artist": {
                                        "value": "<a href='/wiki/User:Author'>Example Author</a>"
                                    },
                                    "LicenseShortName": {"value": "CC BY-SA 4.0"},
                                    "LicenseUrl": {
                                        "value": "https://creativecommons.org/licenses/by-sa/4.0/"
                                    },
                                    "AttributionRequired": {"value": "true"},
                                },
                            }
                        ]
                    }
                ]
            }
        }

    from trip_jinx import place_photos

    monkeypatch.setattr(place_photos, "wiki_payload", public_data)
    place_photos.article_photo.cache_clear()
    turn_id = str(uuid4())
    with Session(app.state.engine) as db:
        owner = db.scalar(sa.select(Account).where(Account.username == "owner"))
        db.add(
            AssistantTurn(
                account_id=owner.id,
                id=turn_id,
                created_at=datetime.now(UTC),
                message="План для Тайбэя",
                reply={
                    "text": "Посмотри башню.",
                    "itinerary": {
                        "title": "Тайбэй",
                        "days": [
                            {
                                "title": "Центр",
                                "stops": [
                                    {
                                        "name": "Тайбэй 101",
                                        "detail": "Поднимись наверх.",
                                        "place_id": None,
                                        "photo_title": "Taipei 101",
                                    },
                                    {
                                        "name": "Прогулка",
                                        "detail": "После обеда.",
                                        "place_id": "city:NYC",
                                    },
                                ],
                            }
                        ],
                    },
                },
            )
        )
        db.commit()

    endpoint = f"/api/assistant/turns/{turn_id}/photos/0"
    owner_client = TestClient(app)
    assert owner_client.get(endpoint + "/0").status_code == 401
    assert log_in(owner_client).status_code == 200
    photo = owner_client.get(endpoint + "/0")
    assert photo.status_code == 200
    assert photo.json()["artist"] == "Example Author"
    assert photo.json()["license"] == "CC BY-SA 4.0"
    assert photo.json()["source_url"].endswith("File:Taipei_101.jpg")
    assert owner_client.get(endpoint + "/1").json() is None

    guest = TestClient(app)
    assert log_in(guest, "traveler", GUEST_PASSWORD).status_code == 200
    assert guest.get(endpoint + "/0").status_code == 404
    place_photos.article_photo.cache_clear()


def test_trips_keep_saved_itineraries_and_status_per_account(app):
    turn_id = str(uuid4())
    itinerary = {
        "title": "Нью-Йорк",
        "days": [
            {
                "title": "Манхэттен",
                "stops": [
                    {
                        "name": "Центральный парк",
                        "detail": "Утренняя прогулка.",
                        "place_id": "city:NYC",
                        "photo_title": "Central Park",
                    }
                ],
            }
        ],
    }
    with Session(app.state.engine) as db:
        owner = db.scalar(sa.select(Account).where(Account.username == "owner"))
        db.add(
            AssistantTurn(
                account_id=owner.id,
                id=turn_id,
                created_at=datetime.now(UTC),
                message="Запланируй поездку",
                reply={"text": "Готово.", "itinerary": itinerary},
            )
        )
        db.commit()

    client = TestClient(app)
    trips = "/api/trips"
    save = f"{trips}/from-assistant/{turn_id}"
    assert client.get(trips).status_code == 401
    assert log_in(client).status_code == 200
    response = client.put(save)
    assert response.status_code == 200
    plan = response.json()
    assert plan["status"] == "planned" and plan["title"] == itinerary["title"]
    assert plan["assistant_turn_id"] == turn_id
    assert client.put(save).json() == plan
    assert client.get(trips).json() == [plan]
    trip = f"{trips}/{plan['id']}"
    assert client.get(trip + "/itinerary").json() == itinerary

    guest = TestClient(app)
    assert log_in(guest, "traveler", GUEST_PASSWORD).status_code == 200
    assert guest.get(trips).json() == []
    assert guest.put(save).status_code == 404
    assert guest.get(trip + "/itinerary").status_code == 404
    assert guest.patch(trip, json={"status": "completed"}).status_code == 404

    details = {
        "title": "Осенний Нью-Йорк",
        "start_on": "2026-10-01",
        "end_on": "2026-10-07",
    }
    assert (
        client.patch(trip, json={"details": details}).json()["title"]
        == details["title"]
    )
    completed = client.patch(trip, json={"status": "completed"}).json()
    assert (
        completed["status"] == "completed"
        and completed["start_on"] == details["start_on"]
    )
    assert client.put(save).json() == completed
    assert client.patch(trip, json={"status": "planned"}).json()["status"] == "planned"
    details["end_on"] = "2026-09-30"
    assert client.patch(trip, json={"details": details}).status_code == 422

    manual = guest.post(trips, json={"title": " Тбилиси ", "status": "completed"})
    assert manual.status_code == 201
    assert (
        manual.json()["title"] == "Тбилиси"
        and manual.json()["assistant_turn_id"] is None
    )
    assert guest.get(trips).json() == [manual.json()]
    assert len(client.get(trips).json()) == 1
    events = client.get("/api/accounts/activity").json()["events"]
    assert [(event["username"], event["action"]) for event in events] == [
        ("traveler", "trip_created"),
        ("owner", "trip_created"),
    ]
