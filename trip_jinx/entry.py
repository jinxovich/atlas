from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import select

from .auth import require_account
from .db import Db
from .journal import PlaceInfo
from .models import Place

Mode = Literal["free", "visa", "evisa", "arrival", "authorization"]
REVIEW_INTERVAL = timedelta(days=90)
TRAVEL_CENTRE = "https://www.iatatravelcentre.com/"
router = APIRouter(prefix="/api/entry", dependencies=[Depends(require_account)])


class Source(BaseModel):
    label: str
    url: HttpUrl


class Rule(BaseModel):
    country_id: str
    mode: Mode
    stay: str | None = None
    summary: str
    sources: list[Source] = Field(min_length=1)
    valid_from: date | None = None
    valid_through: date | None = None

    def applies(self, on: date) -> bool:
        return (self.valid_from is None or self.valid_from <= on) and (
            self.valid_through is None or on <= self.valid_through
        )


class Edition(BaseModel):
    passport: str
    checked_on: date
    rules: list[Rule]

    def current_rules(self, requested_passport: str, on: date) -> list[Rule]:
        if requested_passport != self.passport or not (
            self.checked_on <= on < self.checked_on + REVIEW_INTERVAL
        ):
            return []
        return [rule for rule in self.rules if rule.applies(on)]


class DestinationRule(Rule):
    country: PlaceInfo


class EntryGuide(BaseModel):
    passport: str
    checked_on: date | None
    rules: list[DestinationRule]
    travel_centre: str = TRAVEL_CENTRE


def load_edition() -> Edition:
    return Edition.model_validate_json(
        Path(__file__).with_name("entry_rules.json").read_text(encoding="utf-8")
    )


@router.get("", response_model=EntryGuide)
def entry_guide(db: Db, passport: Annotated[str, Query(max_length=5)] = "RU"):
    edition = load_edition()
    on = datetime.now(UTC).date()
    checked_on = edition.checked_on if passport == edition.passport else None
    rules = edition.current_rules(passport, on)
    if not rules:
        return EntryGuide(passport=passport, checked_on=checked_on, rules=[])
    countries = {
        place.id: place
        for place in db.scalars(
            select(Place).where(
                Place.kind == "country", Place.id.in_(rule.country_id for rule in rules)
            )
        )
    }
    return EntryGuide(
        passport=passport,
        checked_on=checked_on,
        rules=[
            DestinationRule(
                **rule.model_dump(),
                country=PlaceInfo.model_validate(countries[rule.country_id]),
            )
            for rule in rules
            if rule.country_id in countries
        ],
    )
