from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import Engine, func, or_, select
from sqlalchemy.orm import Session

from .auth import CurrentAccount, require_account
from .db import Db
from .journal import PlaceInfo
from .models import Place

Mode = Literal["free", "visa", "evisa", "arrival", "authorization", "domestic"]
PassportCode = Annotated[str, Field(pattern=r"^[A-Z]{2}$")]
REVIEW_INTERVAL = timedelta(days=90)
EDITION_TIME_ZONE = ZoneInfo("Europe/Moscow")
TRAVEL_CENTRE = "https://www.iatatravelcentre.com/"
EDEM_ATLAS_IDS = {
    "PSE": "country:PSX",
    "SJM": "region:NOR-901",
    "SSD": "country:SDS",
    "XKX": "country:KOS",
}
router = APIRouter(prefix="/api/entry", dependencies=[Depends(require_account)])
guest_router = APIRouter(prefix="/api/entry")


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
    checked_on: date | None = None

    def applies(self, on: date) -> bool:
        return (self.valid_from is None or self.valid_from <= on) and (
            self.valid_through is None or on <= self.valid_through
        )


class Edition(BaseModel):
    passport: str
    checked_on: date
    rules: list[Rule]

    def current_rules(
        self, requested_passport: str, on: date, arrival_on: date | None = None
    ) -> list[Rule]:
        if requested_passport != self.passport:
            return []
        active = []
        for rule in self.rules:
            checked_on = rule.checked_on or self.checked_on
            if checked_on <= on < checked_on + REVIEW_INTERVAL and rule.applies(
                arrival_on or on
            ):
                active.append(rule)
        return active


class EdemRule(BaseModel):
    code: Annotated[str, Field(pattern=r"^[A-Z]{3}$")]
    mode: Mode
    stay: str | None = None
    note: str | None = None


class EdemSnapshot(BaseModel):
    passport: Literal["RU"]
    published_on: date
    rules: list[EdemRule]


class EntryRecord(Rule):
    source_date: date
    verified: bool


class DestinationRule(EntryRecord):
    country: PlaceInfo


@dataclass(frozen=True)
class EntryCatalog:
    checked_on: date | None
    reference_on: date | None
    records: dict[str, EntryRecord]


class EntryGuide(BaseModel):
    passport: str
    checked_on: date | None
    reference_on: date | None
    rules: list[DestinationRule]
    travel_centre: str = TRAVEL_CENTRE


class PassportCountry(BaseModel):
    code: PassportCode
    name: str


class GuestEntryGuide(EntryGuide):
    countries: list[PlaceInfo]
    passports: list[PassportCountry]


def entry_today() -> date:
    return datetime.now(EDITION_TIME_ZONE).date()


def load_edition() -> Edition:
    return Edition.model_validate_json(
        Path(__file__).with_name("entry_rules.json").read_text(encoding="utf-8")
    )


@lru_cache(maxsize=1)
def load_edem_snapshot() -> EdemSnapshot:
    return EdemSnapshot.model_validate_json(
        Path(__file__).with_name("entry_edem_ru.json").read_text(encoding="utf-8")
    )


def entry_catalog(
    passport: str, on: date, arrival_on: date | None = None
) -> EntryCatalog:
    edition = load_edition()
    checked_on = edition.checked_on if passport == edition.passport else None
    target_date = arrival_on or on
    reference_on = None
    records: dict[str, EntryRecord] = {}
    if passport == "RU":
        snapshot = load_edem_snapshot()
        if snapshot.published_on <= min(on, target_date):
            reference_on = snapshot.published_on
            for row in snapshot.rules:
                code = EDEM_ATLAS_IDS.get(row.code, f"country:{row.code}")
                records[code] = EntryRecord(
                    country_id=code,
                    mode=row.mode,
                    stay=row.stay,
                    summary=row.note or "",
                    sources=[
                        Source(
                            label="Справочник edem.cc",
                            url=f"https://edem.cc/#/country/{row.code}",
                        )
                    ],
                    source_date=reference_on,
                    verified=False,
                )
    if checked_on is not None:
        verified = {
            rule.country_id for rule in edition.current_rules(passport, on, arrival_on)
        }
        for rule in edition.rules:
            rule_checked_on = rule.checked_on or checked_on
            if not rule.applies(target_date):
                # An older snapshot cannot extend an official rule past its term.
                records.pop(rule.country_id, None)
            elif rule_checked_on <= on:
                records[rule.country_id] = EntryRecord(
                    **rule.model_dump(),
                    source_date=rule_checked_on,
                    verified=rule.country_id in verified,
                )
    return EntryCatalog(
        checked_on=checked_on, reference_on=reference_on, records=records
    )


def known_passport(db: Session, code: str) -> Place | None:
    return db.scalar(
        select(Place)
        .where(Place.kind == "country", Place.code == code)
        .order_by(Place.importance.desc(), Place.id)
        .limit(1)
    )


def passport_options(countries: Iterable[Place]) -> list[PassportCountry]:
    names: dict[str, str] = {}
    for country in countries:
        code = country.code
        if (
            code
            and len(code) == 2
            and code.isascii()
            and code.isalpha()
            and code.isupper()
        ):
            names.setdefault(code, country.name_local or country.name)
    return [PassportCountry(code=code, name=name) for code, name in names.items()]


def describe_destinations(
    rules: Iterable[EntryRecord], places: dict[str, Place]
) -> list[DestinationRule]:
    return [
        DestinationRule(
            **rule.model_dump(),
            country=PlaceInfo.model_validate(places[rule.country_id]),
        )
        for rule in rules
        if rule.country_id in places
    ]


@lru_cache(maxsize=2)
def guest_guide_json(engine: Engine, on: date) -> str:
    passport = "RU"
    catalog = entry_catalog(passport, on)
    statement = (
        select(Place)
        .where(or_(Place.kind == "country", Place.id.in_(catalog.records)))
        .order_by(Place.importance.desc(), Place.id)
    )
    with Session(engine) as db:
        places = {place.id: place for place in db.scalars(statement)}
        countries = [place for place in places.values() if place.kind == "country"]
        return GuestEntryGuide(
            passport=passport,
            checked_on=catalog.checked_on,
            reference_on=catalog.reference_on,
            rules=describe_destinations(catalog.records.values(), places),
            countries=[PlaceInfo.model_validate(place) for place in countries],
            passports=passport_options(countries),
        ).model_dump_json()


@guest_router.get("/guest", response_model=GuestEntryGuide)
def guest_guide(request: Request):
    return Response(
        guest_guide_json(request.app.state.engine, entry_today()),
        media_type="application/json",
        headers={"Cache-Control": "public, max-age=300"},
    )


@router.get("/passports", response_model=list[PassportCountry])
def passport_countries(db: Db):
    return passport_options(
        db.scalars(
            select(Place)
            .where(Place.kind == "country", func.length(Place.code) == 2)
            .order_by(Place.importance.desc(), Place.id)
        )
    )


@router.get("", response_model=EntryGuide)
def entry_guide(
    db: Db,
    account: CurrentAccount,
    passport: Annotated[str | None, Query(max_length=5)] = None,
    include_reference: bool = False,
):
    selected = passport or account.passport_country or "RU"
    if len(selected) == 2:
        selected = selected.upper()
    catalog = entry_catalog(selected, entry_today())
    # Older clients display each returned rule as currently verified.
    rules = [
        rule
        for rule in catalog.records.values()
        if include_reference
        or (
            rule.verified
            and rule.country_id.startswith("country:")
            and rule.mode != "domestic"
        )
    ]
    countries = (
        {
            place.id: place
            for place in db.scalars(
                select(Place).where(Place.id.in_(rule.country_id for rule in rules))
            )
        }
        if rules
        else {}
    )
    return EntryGuide(
        passport=selected,
        checked_on=catalog.checked_on,
        reference_on=catalog.reference_on if include_reference else None,
        rules=describe_destinations(rules, countries),
    )
