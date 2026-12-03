from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator

from .auth import CurrentAccount
from .db import Db
from .entry import PassportCode, known_passport

router = APIRouter(prefix="/api/profile")


class TravelProfile(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    display_name: Annotated[str, StringConstraints(max_length=80)] | None = None
    home_city: Annotated[str, StringConstraints(max_length=120)] | None = None
    travel_preferences: Annotated[str, StringConstraints(max_length=1000)] | None = None
    passport_country: PassportCode | None = None

    @field_validator("display_name", "home_city", "travel_preferences", mode="before")
    @classmethod
    def trim(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value

    @field_validator("passport_country", mode="before")
    @classmethod
    def normalize_passport(cls, value):
        return (value.strip().upper() or None) if isinstance(value, str) else value


@router.get("", response_model=TravelProfile)
def profile(account: CurrentAccount):
    return account


@router.put("", response_model=TravelProfile)
def edit_profile(payload: TravelProfile, account: CurrentAccount, db: Db):
    if (
        payload.passport_country is not None
        and known_passport(db, payload.passport_country) is None
    ):
        raise HTTPException(422, "Выбери страну паспорта из списка.")
    account.display_name = payload.display_name
    account.home_city = payload.home_city
    account.travel_preferences = payload.travel_preferences
    if "passport_country" in payload.model_fields_set:
        account.passport_country = payload.passport_country
    db.commit()
    return account
