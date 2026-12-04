import re
import unicodedata
from datetime import UTC, datetime
from datetime import date as calendar_date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import case, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session, aliased

from .auth import CurrentAccount, require_account
from .db import Db
from .models import AccountActivity, Bookmark, Mark, Place, Visit

PlaceKind = Literal["country", "region", "city", "airport"]
CountryPlaceKind = Literal["region", "city", "airport"]
KINDS = ("country", "region", "city", "airport")
Latitude = Annotated[float, Query(ge=-90, le=90)]
Longitude = Annotated[float, Query(ge=-180, le=180)]
router = APIRouter(prefix="/api", dependencies=[Depends(require_account)])


def normalize(value: str) -> str:
    characters = unicodedata.normalize("NFKD", value.casefold())
    plain = "".join(
        letter for letter in characters if not unicodedata.combining(letter)
    )
    return " ".join(re.findall(r"[^\W_]+", plain))


class PlaceInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    kind: PlaceKind
    name: str
    name_local: str | None
    country_id: str | None
    country_name: str | None = None
    region_id: str | None
    latitude: float
    longitude: float
    code: str | None


class CountryPlace(BaseModel):
    place: PlaceInfo
    region_name: str | None


class CountryPlaces(BaseModel):
    items: list[CountryPlace]
    total: int


class CountryRegion(BaseModel):
    id: str
    name: str


class VisitDetails(BaseModel):
    date: str | None = None
    end_date: str | None = None
    note: str | None = Field(default=None, max_length=500)

    @field_validator("date", "end_date")
    @classmethod
    def validate_date(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not re.fullmatch(r"[0-9]{4}(?:-[0-9]{2}(?:-[0-9]{2})?)?", value):
            raise ValueError("Укажи год, месяц или полную дату.")
        parts = [int(part) for part in value.split("-")]
        try:
            calendar_date(*(parts + [1] * (3 - len(parts))))
        except ValueError as exc:
            raise ValueError("Проверь дату визита.") from exc
        return value

    @field_validator("note")
    @classmethod
    def normalize_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if "\x00" in value:
            raise ValueError("Проверь текст заметки.")
        return value.strip() or None


class NewVisit(VisitDetails):
    id: UUID


class VisitInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    date: str | None
    end_date: str | None
    note: str | None


class JournalPlace(PlaceInfo):
    atlas_listed: bool


class JournalEntry(BaseModel):
    place: JournalPlace
    marked: bool = False
    visits: list[VisitInfo] = Field(default_factory=list)


class Journal(BaseModel):
    entries: list[JournalEntry]
    visited_ids: list[str]
    counts: dict[str, int]
    bookmarks: list[PlaceInfo]


def known_place(db: Session, place_id: str) -> Place:
    place = db.get(Place, place_id)
    if place is None:
        raise HTTPException(404, "Место не найдено.")
    return place


def match_places(statement, query: str):
    words = normalize(query).split()[:8]
    for word in words:
        statement = statement.where(Place.search_text.contains(word, autoescape=True))
    if words:
        phrase = " ".join(words)
        similarity = case(
            (Place.code == phrase.upper(), 0),
            (Place.search_text.startswith(phrase + " ", autoescape=True), 1),
            else_=2,
        )
        statement = statement.order_by(similarity)
    return statement.order_by(Place.importance.desc(), Place.name, Place.id)


@router.get("/places", response_model=list[PlaceInfo])
def places(
    db: Db,
    q: str = Query(default="", max_length=100),
    kind: Annotated[list[PlaceKind] | None, Query(max_length=len(KINDS))] = None,
    country: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=24, ge=1, le=50),
):
    statement = select(Place).where(Place.atlas_listed)
    if kind:
        statement = statement.where(Place.kind.in_(kind))
    if country:
        statement = statement.where(Place.country_id == country)
    return list(db.scalars(match_places(statement, q).limit(limit)))


@router.get("/places/cities", response_model=list[PlaceInfo])
def cities_in_bounds(
    db: Db,
    west: Longitude,
    south: Latitude,
    east: Longitude,
    north: Latitude,
    limit: int = Query(default=150, ge=1, le=200),
):
    if south > north:
        raise HTTPException(422, "Южная граница должна быть ниже северной.")
    longitude_range = (
        Place.longitude.between(west, east)
        if west <= east
        else or_(Place.longitude >= west, Place.longitude <= east)
    )
    statement = (
        select(Place)
        .where(
            Place.kind == "city",
            Place.atlas_listed,
            Place.latitude.between(south, north),
            longitude_range,
        )
        .order_by(Place.importance.desc(), Place.id)
        .limit(limit)
    )
    return list(db.scalars(statement))


@router.get("/places/{place_id}", response_model=PlaceInfo)
def place_detail(place_id: str, db: Db):
    return known_place(db, place_id)


@router.get("/places/{country_id}/regions")
def country_regions(country_id: str, db: Db) -> list[CountryRegion]:
    if known_place(db, country_id).kind != "country":
        raise HTTPException(404, "Страна не найдена.")

    rows = db.execute(
        select(Place.id, func.coalesce(Place.name_local, Place.name)).where(
            Place.country_id == country_id, Place.kind == "region", Place.atlas_listed
        )
    )
    return [CountryRegion(id=region_id, name=name) for region_id, name in rows]


@router.get("/places/{country_id}/children")
def country_places(
    country_id: str,
    db: Db,
    kind: CountryPlaceKind,
    q: str = Query(default="", max_length=100),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=24, ge=1, le=50),
    region_id: str | None = Query(default=None, max_length=100),
) -> CountryPlaces:
    if known_place(db, country_id).kind != "country":
        raise HTTPException(404, "Страна не найдена.")

    statement = select(Place).where(
        Place.country_id == country_id, Place.kind == kind, Place.atlas_listed
    )
    if region_id is not None and kind != "region":
        statement = statement.where(Place.region_id == region_id)
    statement = match_places(statement, q)
    total = (
        db.scalar(select(func.count()).select_from(statement.order_by(None).subquery()))
        or 0
    )
    if offset >= total:
        return CountryPlaces(items=[], total=total)

    region = aliased(Place)
    rows = db.execute(
        statement.add_columns(func.coalesce(region.name_local, region.name))
        .outerjoin(region, Place.region_id == region.id)
        .offset(offset)
        .limit(limit)
    )
    return CountryPlaces(
        items=[
            CountryPlace(place=PlaceInfo.model_validate(place), region_name=region_name)
            for place, region_name in rows
        ],
        total=total,
    )


@router.get("/journal")
def journal(db: Db, account: CurrentAccount) -> Journal:
    entries: dict[str, JournalEntry] = {}
    for place in db.scalars(
        select(Place).join(Mark).where(Mark.account_id == account.id)
    ):
        entries[place.id] = JournalEntry(
            place=JournalPlace.model_validate(place), marked=True
        )
    visits = db.execute(
        select(Visit, Place)
        .join(Place, Visit.place_id == Place.id)
        .where(Visit.account_id == account.id)
        .order_by(Visit.date.desc().nulls_last(), Visit.created_at.desc(), Visit.id)
    )
    for visit, place in visits:
        if place.id not in entries:
            entries[place.id] = JournalEntry(place=JournalPlace.model_validate(place))
        entries[place.id].visits.append(VisitInfo.model_validate(visit))

    visited: dict[str, set[str]] = {kind: set() for kind in KINDS}
    for entry in entries.values():
        place = entry.place
        visited[place.kind].add(place.id)
        if place.kind == "city" and place.region_id:
            visited["region"].add(place.region_id)
        if place.kind in ("city", "region") and place.country_id:
            visited["country"].add(place.country_id)

    visited_ids = set().union(*visited.values())
    inherited = visited_ids.difference(entries)
    if inherited:
        for place in db.scalars(select(Place).where(Place.id.in_(inherited))):
            entries[place.id] = JournalEntry(place=JournalPlace.model_validate(place))

    bookmarks = db.scalars(
        select(Place).join(Bookmark).where(Bookmark.account_id == account.id)
    )
    return Journal(
        entries=sorted(
            entries.values(),
            key=lambda entry: entry.place.name_local or entry.place.name,
        ),
        visited_ids=sorted(visited_ids),
        counts={kind: len(identifiers) for kind, identifiers in visited.items()},
        bookmarks=[
            PlaceInfo.model_validate(place)
            for place in sorted(
                bookmarks, key=lambda place: (place.name_local or place.name, place.id)
            )
        ],
    )


def insert_once(db: Session, model, values: dict, key: str) -> bool:
    insert = postgres_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
    result = db.execute(
        insert(model)
        .values(**values)
        .on_conflict_do_nothing(index_elements=["account_id", key])
    )
    return result.rowcount == 1


@router.put("/journal/marks/{place_id}", status_code=204)
def add_mark(place_id: str, db: Db, account: CurrentAccount):
    known_place(db, place_id)
    insert_once(db, Mark, {"account_id": account.id, "place_id": place_id}, "place_id")
    db.commit()


@router.delete("/journal/marks/{place_id}", status_code=204)
def remove_mark(place_id: str, db: Db, account: CurrentAccount):
    db.execute(
        delete(Mark).where(Mark.account_id == account.id, Mark.place_id == place_id)
    )
    db.commit()


@router.put("/journal/bookmarks/{place_id}", status_code=204)
def add_bookmark(place_id: str, db: Db, account: CurrentAccount):
    known_place(db, place_id)
    insert_once(
        db, Bookmark, {"account_id": account.id, "place_id": place_id}, "place_id"
    )
    db.commit()


@router.delete("/journal/bookmarks/{place_id}", status_code=204)
def remove_bookmark(place_id: str, db: Db, account: CurrentAccount):
    db.execute(
        delete(Bookmark).where(
            Bookmark.account_id == account.id, Bookmark.place_id == place_id
        )
    )
    db.commit()


def check_visit_period(date: str | None, end_date: str | None) -> None:
    if end_date is None:
        return
    if date is None or len(date) != 10 or len(end_date) != 10:
        raise HTTPException(422, "Для периода укажи полные даты начала и окончания.")
    if end_date < date:
        raise HTTPException(422, "Дата окончания должна быть не раньше начала визита.")


@router.post(
    "/journal/places/{place_id}/visits", response_model=VisitInfo, status_code=201
)
def add_visit(place_id: str, payload: NewVisit, db: Db, account: CurrentAccount):
    known_place(db, place_id)
    check_visit_period(payload.date, payload.end_date)
    visit_id = str(payload.id)
    created_at = datetime.now(UTC)
    inserted = insert_once(
        db,
        Visit,
        {
            "account_id": account.id,
            "id": visit_id,
            "place_id": place_id,
            "date": payload.date,
            "end_date": payload.end_date,
            "note": payload.note,
            "created_at": created_at,
        },
        "id",
    )
    visit = db.get(Visit, (account.id, visit_id))
    if visit is None or visit.place_id != place_id:
        raise HTTPException(409, "Эта запись уже связана с другим местом.")
    if inserted:
        db.add(
            AccountActivity(
                account_id=account.id, action="visit_added", occurred_at=created_at
            )
        )
    result = VisitInfo.model_validate(visit)
    db.commit()
    return result


@router.patch("/journal/visits/{visit_id}", response_model=VisitInfo)
def edit_visit(visit_id: UUID, payload: VisitDetails, db: Db, account: CurrentAccount):
    visit = db.get(Visit, (account.id, str(visit_id)), with_for_update=True)
    if visit is None:
        raise HTTPException(404, "Визит не найден.")
    changes = payload.model_dump(exclude_unset=True)
    if {"date", "end_date"} & changes.keys():
        date = changes.get("date", visit.date)
        end_date = changes.get("end_date", visit.end_date)
        check_visit_period(date, end_date)
        changes.update(date=date, end_date=end_date)
    if changes:
        db.execute(
            update(Visit)
            .where(Visit.account_id == account.id, Visit.id == visit.id)
            .values(**changes)
        )
    result = VisitInfo.model_validate(visit)
    db.commit()
    return result


@router.delete("/journal/visits/{visit_id}", status_code=204)
def remove_visit(visit_id: UUID, db: Db, account: CurrentAccount):
    db.execute(
        delete(Visit).where(Visit.account_id == account.id, Visit.id == str(visit_id))
    )
    db.commit()
