import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from typing import Annotated
from urllib.parse import urlencode
from urllib.request import urlopen

from pydantic import BaseModel, Field, ValidationError, field_validator

FLIGHT_CURRENCY = "RUB"
AirportCode = Annotated[str, Field(pattern=r"^[A-Z]{3}$")]


class FlightOffer(BaseModel):
    origin: AirportCode
    destination: AirportCode
    departure_at: datetime
    return_at: datetime | None = None
    price: float = Field(gt=0, allow_inf_nan=False)
    airline: str | None = None
    flight_number: str | None = Field(default=None, coerce_numbers_to_str=True)
    transfers: int | None = Field(default=None, ge=0)
    return_transfers: int | None = Field(default=None, ge=0)
    duration_to: int | None = Field(default=None, ge=0)
    duration_back: int | None = Field(default=None, ge=0)

    @field_validator("return_at", mode="before")
    @classmethod
    def empty_return(cls, value):
        return value or None


class FlightSearchUnavailable(Exception):
    pass


def prices_for_dates(
    token: str,
    origin: str,
    destination: str,
    departure: date,
    return_on: date | None,
    *,
    direct: bool = False,
) -> list[FlightOffer]:
    parameters = {
        "origin": origin,
        "destination": destination,
        "departure_at": departure.isoformat(),
        "one_way": "false" if return_on else "true",
        "currency": FLIGHT_CURRENCY.lower(),
        "market": "ru",
        "sorting": "price",
        "limit": "10",
        "token": token,
    }
    if return_on:
        parameters["return_at"] = return_on.isoformat()
    if direct:
        parameters["direct"] = "true"

    try:
        with urlopen(
            "https://api.travelpayouts.com/aviasales/v3/prices_for_dates?"
            + urlencode(parameters),
            timeout=10,
        ) as response:
            data = json.load(response)
    except (OSError, ValueError):
        raise FlightSearchUnavailable from None
    if (
        not isinstance(data, dict)
        or data.get("success") is not True
        or not isinstance(data.get("data"), list)
        or str(data.get("currency", FLIGHT_CURRENCY)).upper() != FLIGHT_CURRENCY
    ):
        raise FlightSearchUnavailable

    offers = []
    for row in data["data"]:
        if not isinstance(row, dict):
            continue
        try:
            offer = FlightOffer.model_validate(
                {
                    **row,
                    "origin": row.get("origin_airport") or row.get("origin"),
                    "destination": row.get("destination_airport")
                    or row.get("destination"),
                }
            )
        except ValidationError:
            continue
        returned_on = offer.return_at.date() if offer.return_at else None
        if (
            offer.origin == origin
            and offer.destination == destination
            and offer.departure_at.date() == departure
            and returned_on == return_on
        ):
            offers.append(offer)
    return offers


def aviasales_search(
    token: str,
    origin: str,
    destinations: list[str],
    departure: date,
    return_on: date | None,
    *,
    compare: bool = False,
) -> tuple[list[FlightOffer], bool]:
    def lookup(search: tuple[str, bool]) -> list[FlightOffer] | None:
        destination, direct = search
        try:
            return prices_for_dates(
                token, origin, destination, departure, return_on, direct=direct
            )
        except FlightSearchUnavailable:
            return None

    searches = [(destination, False) for destination in destinations]
    if compare:
        # A one-way query can return only the cheapest offer for a route and date.
        searches.extend((destination, True) for destination in destinations)
    with ThreadPoolExecutor(max_workers=len(searches)) as workers:
        batches = list(workers.map(lookup, searches))
    available = [batch for batch in batches if batch is not None]
    if not available:
        raise FlightSearchUnavailable
    offers = [offer for batch in available for offer in batch]
    offers.sort(key=lambda offer: offer.price)
    if compare:
        # Both searches can return the same fare when the cheapest flight is direct.
        offers = list({offer.model_dump_json(): offer for offer in offers}.values())
    return offers if compare else offers[:12], len(available) < len(searches)
