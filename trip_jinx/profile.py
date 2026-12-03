from typing import Annotated

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator

from .auth import CurrentAccount
from .db import Db

router = APIRouter(prefix="/api/profile")


class TravelProfile(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    display_name: Annotated[str, StringConstraints(max_length=80)] | None = None
    home_city: Annotated[str, StringConstraints(max_length=120)] | None = None
    travel_preferences: Annotated[str, StringConstraints(max_length=1000)] | None = None

    @field_validator("display_name", "home_city", "travel_preferences", mode="before")
    @classmethod
    def trim(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value


@router.get("", response_model=TravelProfile)
def profile(account: CurrentAccount):
    return account


@router.put("", response_model=TravelProfile)
def edit_profile(payload: TravelProfile, account: CurrentAccount, db: Db):
    account.display_name = payload.display_name
    account.home_city = payload.home_city
    account.travel_preferences = payload.travel_preferences
    db.commit()
    return account
