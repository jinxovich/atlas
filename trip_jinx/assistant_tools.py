from dataclasses import dataclass, field
from datetime import date
from typing import Annotated, Literal

from fastapi import HTTPException
from openai import pydantic_function_tool
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .browser_reader import read_public_page
from .config import Settings
from .flights import FlightQuery, FlightResults, find_airports, find_prices
from .journal import PlaceInfo, match_places
from .models import Place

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


class FlightCard(BaseModel):
    origin: str
    destination: str
    departure: date
    return_on: date | None
    adults: int
    results: FlightResults


class TripStop(BaseModel):
    name: Name
    detail: Annotated[str, Field(min_length=1, max_length=360)]
    place_id: PlaceId | None
    photo_title: Name | None = None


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
            "Найди недавние цены Aviasales и ссылки на актуальный поиск. "
            "Укажи IATA аэропорта вылета, точные даты и число взрослых. "
            "destination_id — ID города, страны или аэропорта из каталога, "
            "либо null для выбранного места. return_on — null для билета в одну сторону."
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
            "Покажи пользователю маршрут по дням. Добавляй переезды в описание остановок. "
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
    flights: list[FlightCard] = field(default_factory=list)
    itinerary: Itinerary | None = None
    opened_pages: int = 0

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
            )
            card = FlightCard(
                origin=query.origin_iata,
                destination=destination.name_local or destination.name,
                departure=query.departure,
                return_on=query.return_on,
                adults=query.adults,
                results=results.model_copy(update={"offers": results.offers[:6]}),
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
        stops = [stop for day in itinerary.days for stop in day.stops if stop.place_id]
        if stops:
            with Session(self.engine) as db:
                known = set(
                    db.scalars(
                        select(Place.id).where(
                            Place.id.in_({stop.place_id for stop in stops})
                        )
                    )
                )
            for stop in stops:
                if stop.place_id not in known:
                    stop.place_id = None
        self.itinerary = itinerary
        return {"visible_days": len(itinerary.days)}
