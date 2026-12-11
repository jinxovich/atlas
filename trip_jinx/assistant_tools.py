from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date
from typing import Annotated, Literal

from fastapi import HTTPException
from openai import pydantic_function_tool
from pydantic import BaseModel, Field, ValidationError
from pydantic.json_schema import SkipJsonSchema
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .browser_reader import read_public_page
from .config import Settings
from .entry import (
    TRAVEL_CENTRE,
    PassportCode,
    entry_catalog,
    entry_today,
    known_passport,
)
from .flights import (
    FlightComparison,
    FlightPriority,
    FlightQuery,
    FlightResults,
    compare_offers,
    find_airports,
    find_prices,
)
from .journal import PlaceInfo, known_place, match_places
from .models import Place
from .road_routes import RoadEstimate, driving_link, estimate_drive

PlaceId = Annotated[str, Field(min_length=1, max_length=64)]
Name = Annotated[str, Field(min_length=1, max_length=120)]


class PlaceSearch(BaseModel):
    query: Annotated[str, Field(min_length=2, max_length=100)]
    kind: Literal["country", "region", "city", "airport"] | None
    country_id: PlaceId | None


class AirportSearch(BaseModel):
    query: Annotated[str, Field(min_length=2, max_length=100)]


class WebSearch(BaseModel):
    query: Annotated[str, Field(min_length=2, max_length=240)]


class ReadPage(BaseModel):
    url: Annotated[str, Field(min_length=8, max_length=2048)]


class FlightSearch(BaseModel):
    origin_iata: Annotated[str, Field(pattern=r"^[A-Z]{3}$")]
    destination_id: PlaceId | None
    departure: date
    return_on: date | None
    adults: Annotated[int, Field(ge=1, le=9)]
    priority: FlightPriority | None = None
    max_price: Annotated[float, Field(gt=0, allow_inf_nan=False)] | None = None
    max_transfers: Annotated[int, Field(ge=0)] | None = None


class EntryCheck(BaseModel):
    destination_id: PlaceId | None
    passport_country: PassportCode | None
    arrival_on: date | None


class FlightCard(BaseModel):
    origin: str
    destination: str
    departure: date
    return_on: date | None
    adults: int
    results: FlightResults
    comparison: FlightComparison | None = None


class TransportLeg(BaseModel):
    mode: Literal["flight", "train", "car", "bus", "ferry", "walk", "other"]
    origin: Name
    destination: Name
    origin_id: PlaceId | None = None
    destination_id: PlaceId | None = None
    departure_on: date | None = None
    detail: Annotated[str, Field(min_length=1, max_length=460)]
    border_crossing: Name | None = None
    source_url: Annotated[str, Field(max_length=2000)] | None = None
    schedule_on_date: bool = False
    road: SkipJsonSchema[RoadEstimate | None] = None
    road_url: SkipJsonSchema[str | None] = None
    crosses_border: SkipJsonSchema[bool] = False


class TripStop(BaseModel):
    name: Name
    detail: Annotated[str, Field(min_length=1, max_length=360)]
    place_id: PlaceId | None
    photo_title: Name | None = None
    transfers: Annotated[list[TransportLeg], Field(max_length=5)] = Field(
        default_factory=list, exclude_if=lambda transfers: not transfers
    )


class TripDay(BaseModel):
    title: Name
    stops: Annotated[list[TripStop], Field(min_length=1, max_length=8)]


class Itinerary(BaseModel):
    title: Name
    days: Annotated[list[TripDay], Field(min_length=1, max_length=21)]


TOOLS = {
    "find_places": (
        PlaceSearch,
        (
            "Найди страну, регион, город или аэропорт в каталоге атласа. "
            "Передай null для kind и country_id, когда фильтр не нужен."
        ),
    ),
    "find_airports": (
        AirportSearch,
        (
            "Найди аэропорты вылета по названию города или коду IATA. "
            "Возвращает только аэропорты с регулярными рейсами."
        ),
    ),
    "find_flights": (
        FlightSearch,
        (
            "Сравни недавние предложения Aviasales и порекомендуй перелёт. "
            "Укажи IATA аэропорта вылета, точные даты и число взрослых. "
            "destination_id — ID города, страны или аэропорта из каталога, "
            "либо null для выбранного места. return_on — null для билета в одну сторону. "
            "priority: price — дешевле, duration — быстрее, transfers — меньше пересадок, "
            "balanced или null — меньше пересадок, затем быстрее в пределах 120% "
            "цены самого дешёвого подходящего варианта. "
            "max_price — если задан потолок цены в рублях на одного пассажира за "
            "весь авиабилет, иначе null. max_transfers — максимум в каждом направлении "
            "при явном ограничении (0 для прямого рейса), иначе null."
        ),
    ),
    "check_entry_rules": (
        EntryCheck,
        (
            "Посмотри условия туристического въезда по паспорту и дате. "
            "Для выбранного на карте места передавай destination_id=null, иначе ID из атласа. "
            "Для паспорта из профиля передавай passport_country=null, для явно указанного "
            "другого паспорта — двубуквенный код страны. Если дата неизвестна, используй arrival_on=null. "
            "Статусы reference и unknown требуют сверки с актуальным официальным источником."
        ),
    ),
    "read_page": (
        ReadPage,
        (
            "Открой публичную страницу в Chromium и прочитай видимый текст. "
            "Используй URL из сообщения пользователя или из найденного источника."
        ),
    ),
    "show_itinerary": (
        Itinerary,
        (
            "Покажи маршрут по дням. Переезды перед каждой остановкой добавляй в transfers "
            "в порядке поездки. Для каждой пересадки на другой транспорт создай отдельный "
            "участок. Названия одноимённых городов уточняй страной или регионом. "
            "Для origin_id и destination_id используй только ID из атласа. "
            "В source_url передавай точную ссылку из результата инструмента, которая "
            "подтверждает данный участок. schedule_on_date=true только если источник "
            "показывает расписание на departure_on. "
            "Для кнопки на карте передавай place_id из каталога или выбранного места. "
            "Если у остановки нет известного ID, передавай null. Для реального места "
            "передавай точный заголовок его статьи Википедии на русском или английском "
            "в photo_title. Уточняй заголовки одноимённых мест. Для общих действий "
            "и мест без подходящей статьи передавай photo_title=null."
        ),
    ),
}


def _strip_text_limits(schema):
    # The Responses API accepts a subset of JSON Schema. Pydantic still
    # applies string length constraints when executing the tool.
    if isinstance(schema, dict):
        schema.pop("minLength", None)
        schema.pop("maxLength", None)
        for value in schema.values():
            _strip_text_limits(value)
    elif isinstance(schema, list):
        for value in schema:
            _strip_text_limits(value)


def _function_definition(name: str, schema: type[BaseModel], description: str) -> dict:
    definition = pydantic_function_tool(schema, name=name, description=description)[
        "function"
    ]
    _strip_text_limits(definition["parameters"])
    return definition


FUNCTIONS = [
    _function_definition(name, schema, description)
    for name, (schema, description) in TOOLS.items()
]
RESPONSE_TOOLS = [{"type": "web_search"}] + [
    {"type": "function", **definition} for definition in FUNCTIONS
]
SELECTEL_TOOLS = [
    {"type": "function", "function": definition}
    for definition in [
        *FUNCTIONS,
        _function_definition(
            "search_web",
            WebSearch,
            "Проверь изменчивые сведения по публичным источникам. Передавай один "
            "короткий запрос по теме без персональных данных.",
        ),
    ]
]


@dataclass
class AssistantTools:
    engine: Engine
    settings: Settings
    place: PlaceInfo | None
    passport_country: str | None = None
    flights: list[FlightCard] = field(default_factory=list)
    itinerary: Itinerary | None = None
    opened_pages: int = 0
    road_estimates: dict[tuple[str, str], RoadEstimate | None] = field(
        default_factory=dict
    )

    def available(self, schemas: list[dict]) -> list[dict]:
        if self.settings.browser_socket:
            return schemas
        return [
            schema
            for schema in schemas
            if (schema.get("name") or schema.get("function", {}).get("name"))
            != "read_page"
        ]

    def execute(self, name: str, arguments: str) -> dict:
        if name not in TOOLS:
            return {"error": "Инструмент недоступен."}
        schema, _ = TOOLS[name]
        try:
            query = schema.model_validate_json(arguments)
            return getattr(self, name)(query)
        except ValidationError:
            return {"error": "Проверь параметры инструмента."}
        except HTTPException as error:
            return {"error": error.detail}

    def check_entry_rules(self, query: EntryCheck) -> dict:
        passport = query.passport_country or self.passport_country
        if not passport:
            return {"status": "passport_required"}
        with Session(self.engine) as db:
            issuer = known_passport(db, passport)
            if issuer is None:
                return {"status": "passport_required"}
            place = (
                known_place(db, query.destination_id)
                if query.destination_id
                else self.place
            )
            if place is None:
                return {"status": "destination_required"}
            catalog = entry_catalog(passport, entry_today(), query.arrival_on)
            destinations = (place.id, place.region_id, place.country_id)
            rule = next(
                (
                    catalog.records[key]
                    for key in destinations
                    if key in catalog.records
                ),
                None,
            )
            destination_id = rule.country_id if rule else place.country_id or place.id
            destination = db.get(Place, destination_id) or place
            return {
                "status": ("verified" if rule.verified else "reference")
                if rule
                else "unknown",
                "passport_country": passport,
                "passport_name": issuer.name_local or issuer.name,
                "destination": destination.name_local or destination.name,
                "arrival_on": query.arrival_on.isoformat()
                if query.arrival_on
                else None,
                "rule": rule.model_dump(mode="json") if rule else None,
                "travel_centre": TRAVEL_CENTRE,
            }

    def find_places(self, query: PlaceSearch) -> dict:
        statement = select(Place)
        if query.kind:
            statement = statement.where(Place.kind == query.kind)
        if query.country_id:
            statement = statement.where(Place.country_id == query.country_id)
        with Session(self.engine) as db:
            return {
                "places": [
                    PlaceInfo.model_validate(place).model_dump(mode="json")
                    for place in db.scalars(
                        match_places(statement, query.query).limit(6)
                    )
                ]
            }

    def find_airports(self, query: AirportSearch) -> dict:
        with Session(self.engine) as db:
            return {
                "airports": [
                    airport.model_dump(mode="json")
                    for airport in find_airports(db, query.query)
                ]
            }

    def find_flights(self, query: FlightSearch) -> dict:
        destination_id = query.destination_id or (self.place.id if self.place else None)
        if not destination_id:
            return {"error": "Уточни место назначения."}
        with Session(self.engine) as db:
            origin = db.scalar(
                select(Place)
                .where(Place.scheduled_iata == query.origin_iata)
                .order_by(Place.importance.desc(), Place.id)
                .limit(1)
            )
            if origin is None:
                return {"error": "Уточни аэропорт вылета через find_airports."}
            destination = db.get(Place, destination_id)
            if destination is None:
                return {"error": "Уточни место назначения через find_places."}
            results = find_prices(
                FlightQuery(
                    origin_id=origin.id,
                    destination_id=destination_id,
                    departure=query.departure,
                    return_on=query.return_on,
                    adults=query.adults,
                ),
                db,
                self.settings.travelpayouts_api_token,
                compare=True,
            )
            comparison = None
            if results.offers:
                offers, comparison = compare_offers(
                    results.offers,
                    query.priority or "balanced",
                    query.max_price,
                    query.max_transfers,
                )
                results = results.model_copy(update={"offers": offers})
            card = FlightCard(
                origin=query.origin_iata,
                destination=destination.name_local or destination.name,
                departure=query.departure,
                return_on=query.return_on,
                adults=query.adults,
                results=results,
                comparison=comparison,
            )
        if card not in self.flights:
            self.flights.append(card)
        return card.model_dump(mode="json")

    def read_page(self, query: ReadPage) -> dict:
        if not self.settings.browser_socket:
            return {"error": "Chromium пока недоступен."}
        if self.opened_pages >= 2:
            return {"error": "Уже открыты две страницы для этого сообщения."}
        self.opened_pages += 1
        return read_public_page(self.settings.browser_socket, query.url)

    def show_itinerary(self, itinerary: Itinerary) -> dict:
        stops = [stop for day in itinerary.days for stop in day.stops]
        transfers = [leg for stop in stops for leg in stop.transfers]
        ids = {stop.place_id for stop in stops if stop.place_id}
        ids.update(
            place_id
            for leg in transfers
            for place_id in (leg.origin_id, leg.destination_id)
            if place_id
        )
        places = {}
        if ids:
            with Session(self.engine) as db:
                places = {
                    place.id: place
                    for place in db.scalars(select(Place).where(Place.id.in_(ids)))
                }
        for stop in stops:
            if stop.place_id not in places:
                stop.place_id = None
        drive_legs: dict[tuple[str, str], list[TransportLeg]] = {}
        for leg in transfers:
            origin = places.get(leg.origin_id)
            destination = places.get(leg.destination_id)
            leg.origin_id = origin.id if origin else None
            leg.destination_id = destination.id if destination else None
            leg.crosses_border = bool(
                leg.border_crossing
                or (
                    origin
                    and destination
                    and origin.country_id
                    and destination.country_id
                    and origin.country_id != destination.country_id
                )
            )
            leg.road = None
            leg.road_url = None
            if leg.mode != "car":
                continue
            start = _road_point(origin, leg.origin)
            end = _road_point(destination, leg.destination)
            leg.road_url = driving_link(start, end)
            if (
                start != end
                and origin
                and destination
                and (
                    origin.kind in {"city", "airport"}
                    and destination.kind in {"city", "airport"}
                )
            ):
                drive_legs.setdefault((start, end), []).append(leg)
        self.add_road_estimates(drive_legs)
        self.itinerary = itinerary
        return {
            "visible_days": len(itinerary.days),
            "road_estimates": [
                {
                    "origin": leg.origin,
                    "destination": leg.destination,
                    **leg.road.model_dump(),
                }
                for leg in transfers
                if leg.road is not None
            ],
        }

    def add_road_estimates(
        self, legs: dict[tuple[str, str], list[TransportLeg]]
    ) -> None:
        token = self.settings.geoapify_api_key
        if not token:
            return
        pending = [pair for pair in legs if pair not in self.road_estimates][
            : max(0, 6 - len(self.road_estimates))
        ]
        if pending:
            with ThreadPoolExecutor(max_workers=3) as pool:
                estimates = pool.map(lambda pair: estimate_drive(token, *pair), pending)
                self.road_estimates.update(zip(pending, estimates, strict=True))
        for pair, transfers in legs.items():
            estimate = self.road_estimates.get(pair)
            if estimate is not None:
                for leg in transfers:
                    leg.road = estimate
                    leg.crosses_border |= len(set(estimate.country_code)) > 1


def _road_point(place: Place | None, name: str) -> str:
    if place and place.kind in {"city", "airport"}:
        return f"{place.latitude:.6f},{place.longitude:.6f}"
    return name
