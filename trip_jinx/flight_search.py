import json
from datetime import date, datetime
from urllib.parse import urlencode, urlsplit
from urllib.request import urlopen

from pydantic import BaseModel, Field, ValidationError

FLIGHT_CURRENCY = "RUB"


class AirportTime(BaseModel):
    id: str
    time: datetime


class FlightLeg(BaseModel):
    departure_airport: AirportTime
    arrival_airport: AirportTime
    airline: str
    flight_number: str = ""


class FlightOffer(BaseModel):
    flights: list[FlightLeg] = Field(min_length=1)
    total_duration: int = Field(ge=1)
    price: int = Field(ge=0)
    departure_token: str | None = None


class FlightSearchUnavailable(Exception):
    pass


def google_flights_search(
    api_key: str,
    origin: str,
    destinations: list[str],
    departure: date,
    return_on: date | None,
    adults: int,
    departure_token: str | None,
) -> tuple[list[FlightOffer], str | None]:
    parameters = {
        "engine": "google_flights",
        "api_key": api_key,
        "departure_id": origin,
        "arrival_id": ",".join(destinations),
        "outbound_date": departure.isoformat(),
        "type": "1" if return_on else "2",
        "adults": str(adults),
        "currency": FLIGHT_CURRENCY,
        "hl": "ru",
    }
    if return_on:
        parameters["return_date"] = return_on.isoformat()
    if departure_token:
        parameters["departure_token"] = departure_token

    try:
        with urlopen(
            "https://serpapi.com/search.json?" + urlencode(parameters), timeout=12
        ) as response:
            data = json.load(response)
    except (OSError, ValueError):
        raise FlightSearchUnavailable from None
    if not isinstance(data, dict):
        raise FlightSearchUnavailable
    if error := data.get("error"):
        if isinstance(error, str) and "no flights" in error.lower():
            return [], None
        raise FlightSearchUnavailable

    offers = []
    for group in ("best_flights", "other_flights"):
        results = data.get(group) or []
        if not isinstance(results, list):
            continue
        for result in results:
            try:
                offers.append(FlightOffer.model_validate(result))
            except ValidationError:
                continue
    offers.sort(key=lambda offer: (offer.price, offer.total_duration))
    metadata = data.get("search_metadata")
    link = metadata.get("google_flights_url") if isinstance(metadata, dict) else None
    return offers[:12], google_flights_url(link)


def google_flights_url(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        url = urlsplit(value)
    except ValueError:
        return None
    if (
        url.scheme == "https"
        and url.netloc in ("www.google.com", "google.com")
        and url.path.rstrip("/") in ("/travel/flights", "/travel/flights/search")
    ):
        return value
    return None
