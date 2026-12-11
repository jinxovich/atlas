from datetime import date, timedelta
from math import asin, cos, inf, radians, sin, sqrt
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import require_account
from .db import Db
from .flight_search import (
    FLIGHT_CURRENCY,
    FlightOffer,
    FlightSearchUnavailable,
    aviasales_search,
)
from .journal import known_place, match_places
from .models import Place

router = APIRouter(prefix="/api/flights", dependencies=[Depends(require_account)])
AIRPORTS_PER_SEARCH = 5
CITY_AIRPORT_DISTANCE_KM = 180
PlaceId = Annotated[str, Field(min_length=1, max_length=64)]
FlightPriority = Literal["balanced", "price", "duration", "transfers"]
BALANCED_PRICE_RATIO = 1.2


class FlightAirport(BaseModel):
    id: str
    name: str
    code: str
    distance_km: int | None = None


class FlightDestinations(BaseModel):
    airports: list[FlightAirport]
    search_airports: int
    provider_enabled: bool


class FlightQuery(BaseModel):
    origin_id: PlaceId
    destination_id: PlaceId
    airport_id: PlaceId | None = None
    departure: date
    return_on: date | None = None
    adults: int = Field(default=1, ge=1, le=9)


class FlightLink(BaseModel):
    airport: str
    url: str


class FlightListing(FlightOffer):
    search_url: str | None = None


class FlightResults(BaseModel):
    status: Literal["offers", "empty", "unconfigured", "unavailable"]
    offers: list[FlightListing] = Field(default_factory=list)
    currency: str = FLIGHT_CURRENCY
    partial: bool = False
    alternatives: list[FlightLink]


class FlightComparison(BaseModel):
    recommended: int | None
    cheapest: int | None
    fastest: int | None


def total_for_trip(
    offer: FlightListing, outward: int | None, inward: int | None
) -> float:
    if outward is None or (offer.return_at and inward is None):
        return inf
    return outward + ((inward or 0) if offer.return_at else 0)


def compare_offers(
    offers: list[FlightListing],
    priority: FlightPriority,
    max_price: float | None,
    max_transfers: int | None,
) -> tuple[list[FlightListing], FlightComparison]:
    prices = [offer.price for offer in offers]
    durations = [
        total_for_trip(offer, offer.duration_to or None, offer.duration_back or None)
        for offer in offers
    ]
    transfers = [
        total_for_trip(offer, offer.transfers, offer.return_transfers)
        for offer in offers
    ]
    eligible = [
        index
        for index, offer in enumerate(offers)
        if (max_price is None or offer.price <= max_price)
        and (
            max_transfers is None
            or (
                offer.transfers is not None
                and offer.transfers <= max_transfers
                and (
                    not offer.return_at
                    or (
                        offer.return_transfers is not None
                        and offer.return_transfers <= max_transfers
                    )
                )
            )
        )
    ]
    cheapest = min(eligible, key=lambda i: (prices[i], durations[i]), default=None)
    fastest = min(
        (i for i in eligible if durations[i] < inf),
        key=lambda i: (durations[i], prices[i], transfers[i]),
        default=None,
    )
    recommended = cheapest
    if priority == "duration":
        recommended = fastest
    elif priority == "transfers":
        recommended = min(
            (i for i in eligible if transfers[i] < inf),
            key=lambda i: (transfers[i], durations[i], prices[i]),
            default=None,
        )
    elif priority == "balanced" and cheapest is not None:
        recommended = min(
            (
                i
                for i in eligible
                if prices[i] <= prices[cheapest] * BALANCED_PRICE_RATIO
            ),
            key=lambda i: (transfers[i], durations[i], prices[i]),
        )

    ordered = list(
        dict.fromkeys(
            i
            for i in (recommended, cheapest, fastest, *eligible, *range(len(offers)))
            if i is not None
        )
    )[:6]
    positions = {source: displayed for displayed, source in enumerate(ordered)}
    return [offers[i] for i in ordered], FlightComparison(
        recommended=positions[recommended] if recommended is not None else None,
        cheapest=positions[cheapest] if cheapest is not None else None,
        fastest=positions[fastest] if fastest is not None else None,
    )


def scheduled_airports():
    return select(Place).where(Place.scheduled_iata.is_not(None))


def airport_info(place: Place, distance_km: float | None = None) -> FlightAirport:
    return FlightAirport(
        id=place.id,
        name=place.name_local or place.name,
        code=place.scheduled_iata,
        distance_km=round(distance_km) if distance_km is not None else None,
    )


def distance_km(first: Place, second: Place) -> float:
    lat1, lat2 = radians(first.latitude), radians(second.latitude)
    dlon = radians(second.longitude - first.longitude)
    value = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return 6371 * 2 * asin(min(1, sqrt(value)))


def nearby_airports(db: Session, city: Place) -> list[FlightAirport]:
    statement = scheduled_airports()
    if city.country_id:
        statement = statement.where(Place.country_id == city.country_id)
    candidates = sorted(
        ((distance_km(city, airport), airport) for airport in db.scalars(statement)),
        key=lambda pair: (pair[0], -pair[1].importance, pair[1].id),
    )
    return [
        airport_info(airport, distance)
        for distance, airport in candidates[:AIRPORTS_PER_SEARCH]
        if distance <= CITY_AIRPORT_DISTANCE_KM
    ]


def country_airports(db: Session, country: Place) -> list[FlightAirport]:
    airports = list(
        db.scalars(
            scheduled_airports()
            .where(Place.country_id == country.id)
            .order_by(Place.importance.desc(), Place.name, Place.id)
        )
    )
    major_cities = db.scalars(
        select(Place)
        .where(Place.kind == "city", Place.country_id == country.id)
        .order_by(Place.importance.desc(), Place.id)
        .limit(15)
    )
    hubs = {}
    for city in major_cities:
        nearby = [
            (distance, airport)
            for airport in airports
            if (distance := distance_km(city, airport)) <= 80
        ]
        best = min(
            nearby,
            key=lambda pair: (-pair[1].importance, pair[0], pair[1].id),
            default=None,
        )
        if best:
            hub = best[1]
            hubs[hub.id] = hub
        if len(hubs) == AIRPORTS_PER_SEARCH:
            break
    ordered = [
        *hubs.values(),
        *(airport for airport in airports if airport.id not in hubs),
    ]
    return [airport_info(airport) for airport in ordered]


def destination_airports(db: Session, place: Place) -> list[FlightAirport]:
    if place.kind == "airport":
        return [airport_info(place)] if place.scheduled_iata else []
    if place.kind == "city":
        return nearby_airports(db, place)
    if place.kind == "country":
        return country_airports(db, place)
    raise HTTPException(422, "Выбери город, страну или аэропорт.")


@router.get("/airports", response_model=list[FlightAirport])
def search_airports(db: Db, q: Annotated[str, Query(min_length=2, max_length=100)]):
    return find_airports(db, q)


def find_airports(db: Session, q: str) -> list[FlightAirport]:
    matches = db.scalars(match_places(scheduled_airports(), q).limit(8))
    airports = {airport.id: airport_info(airport) for airport in matches}
    city = db.scalar(
        match_places(select(Place).where(Place.kind == "city"), q).limit(1)
    )
    if city:
        for airport in nearby_airports(db, city):
            airports.setdefault(airport.id, airport)
    return list(airports.values())[:10]


@router.get("/destinations/{place_id}", response_model=FlightDestinations)
def destinations(place_id: str, db: Db, request: Request):
    airports = destination_airports(db, known_place(db, place_id))
    return FlightDestinations(
        airports=airports,
        search_airports=min(len(airports), AIRPORTS_PER_SEARCH),
        provider_enabled=bool(request.app.state.settings.travelpayouts_api_token),
    )


def aviasales_link(origin: str, destination: str, query: FlightQuery) -> FlightLink:
    outward = f"{query.departure:%d%m}"
    returning = f"{query.return_on:%d%m}" if query.return_on else ""
    return FlightLink(
        airport=destination,
        url=f"https://www.aviasales.ru/search/{origin}{outward}{destination}{returning}{query.adults}",
    )


def resolve_route(db: Session, query: FlightQuery) -> tuple[str, list[str]]:
    today = date.today()
    if query.departure < today:
        raise HTTPException(422, "Выбери вылет на сегодня или позже.")
    if query.return_on and query.return_on < query.departure:
        raise HTTPException(422, "Дата возвращения должна быть после вылета.")
    origin = known_place(db, query.origin_id)
    if not origin.scheduled_iata:
        raise HTTPException(422, "Выбери аэропорт вылета.")
    airports = destination_airports(db, known_place(db, query.destination_id))
    if query.airport_id:
        airports = [airport for airport in airports if airport.id == query.airport_id]
    airports = [
        airport for airport in airports if airport.code != origin.scheduled_iata
    ]
    codes = list(dict.fromkeys(airport.code for airport in airports))[
        :AIRPORTS_PER_SEARCH
    ]
    if not codes:
        raise HTTPException(422, "Выбери другой аэропорт назначения.")
    return origin.scheduled_iata, codes


def search_links(origin: str, codes: list[str], query: FlightQuery) -> list[FlightLink]:
    # Aviasales uses day and month in its links, so only link to the upcoming year.
    if (query.return_on or query.departure) >= date.today() + timedelta(days=365):
        return []
    return [aviasales_link(origin, code, query) for code in codes]


@router.post("/search", response_model=FlightResults)
def prepare_links(query: FlightQuery, db: Db):
    # Older installed clients expect a different offer format on this endpoint.
    origin, codes = resolve_route(db, query)
    return FlightResults(
        status="unconfigured", alternatives=search_links(origin, codes, query)
    )


@router.post("/prices", response_model=FlightResults)
def search_prices(query: FlightQuery, db: Db, request: Request):
    return find_prices(query, db, request.app.state.settings.travelpayouts_api_token)


def find_prices(
    query: FlightQuery, db: Session, token: str, *, compare: bool = False
) -> FlightResults:
    origin, codes = resolve_route(db, query)
    links = search_links(origin, codes, query)
    if not token:
        return FlightResults(status="unconfigured", alternatives=links)
    try:
        offers, partial = aviasales_search(
            token, origin, codes, query.departure, query.return_on, compare=compare
        )
    except FlightSearchUnavailable:
        return FlightResults(status="unavailable", alternatives=links)
    urls = {link.airport: link.url for link in links}
    return FlightResults(
        status="offers" if offers else "empty",
        offers=[
            FlightListing(**offer.model_dump(), search_url=urls.get(offer.destination))
            for offer in offers
        ],
        partial=partial,
        alternatives=links,
    )
