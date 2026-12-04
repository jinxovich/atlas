import json
from urllib.parse import urlencode
from urllib.request import urlopen

from pydantic import BaseModel, Field, ValidationError


class RoadEstimate(BaseModel):
    distance: float = Field(ge=0, allow_inf_nan=False)
    time: float = Field(ge=0, allow_inf_nan=False)
    country_code: list[str] = Field(default_factory=list)
    ferry: bool = False


def driving_link(origin: str, destination: str) -> str:
    return "https://www.google.com/maps/dir/?" + urlencode(
        {
            "api": 1,
            "origin": origin,
            "destination": destination,
            "travelmode": "driving",
        }
    )


def estimate_drive(token: str, origin: str, destination: str) -> RoadEstimate | None:
    parameters = urlencode(
        {
            "apiKey": token,
            "waypoints": f"{origin}|{destination}",
            "mode": "drive",
            "format": "json",
            "details": "admin_areas",
            "units": "metric",
        }
    )
    try:
        with urlopen(
            f"https://api.geoapify.com/v1/routing?{parameters}", timeout=4
        ) as response:
            data = json.load(response)
        return RoadEstimate.model_validate(data["results"][0])
    except (OSError, ValueError, KeyError, IndexError, TypeError, ValidationError):
        return None
