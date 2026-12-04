from datetime import UTC, date, datetime
from typing import Annotated, Literal, Self
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .assistant_tools import Itinerary, PlaceId
from .auth import CurrentAccount
from .db import Db
from .journal import PlaceInfo, insert_once
from .models import AccountActivity, AssistantTurn, Mark, Place, Trip

router = APIRouter(prefix="/api/trips")
TripStatus = Literal["planned", "completed"]


class TripDetails(BaseModel):
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
    ]
    start_on: date | None = None
    end_on: date | None = None

    @model_validator(mode="after")
    def verify_date_order(self) -> Self:
        if self.start_on and self.end_on and self.end_on < self.start_on:
            raise ValueError("Дата окончания должна быть не раньше начала поездки.")
        return self


class NewTrip(TripDetails):
    status: TripStatus


class TripInfo(NewTrip):
    model_config = ConfigDict(from_attributes=True)

    id: str
    assistant_turn_id: str | None


class TripChanges(BaseModel):
    details: TripDetails | None = None
    status: TripStatus | None = None
    visited_place_ids: list[PlaceId] = Field(default_factory=list, max_length=168)

    @model_validator(mode="after")
    def verify_visited_places(self) -> Self:
        if self.visited_place_ids and self.status != "completed":
            raise ValueError("Места можно отметить при завершении поездки.")
        return self


class TripRoute(BaseModel):
    itinerary: Itinerary
    places: list[PlaceInfo]


def owned_trip(db: Db, account_id: int, trip_id: UUID) -> Trip:
    trip = db.get(Trip, (account_id, str(trip_id)))
    if trip is None:
        raise HTTPException(404, "Поездка не найдена.")
    return trip


def saved_itinerary(db: Db, account_id: int, turn_id: str) -> Itinerary:
    turn = db.get(AssistantTurn, (account_id, turn_id))
    itinerary = turn.reply.get("itinerary") if turn else None
    if itinerary is None:
        raise HTTPException(404, "Маршрут не найден.")
    return Itinerary.model_validate(itinerary)


@router.get("", response_model=list[TripInfo])
def list_trips(db: Db, account: CurrentAccount):
    return list(
        db.scalars(
            select(Trip)
            .where(Trip.account_id == account.id)
            .order_by(Trip.created_at.desc(), Trip.id)
        )
    )


def commit_new_trip(db: Db, trip: Trip) -> None:
    db.add(trip)
    db.add(
        AccountActivity(
            account_id=trip.account_id,
            action="trip_created",
            occurred_at=trip.created_at,
        )
    )
    db.commit()


@router.post("", response_model=TripInfo, status_code=201)
def add_trip(payload: NewTrip, db: Db, account: CurrentAccount):
    trip = Trip(
        account_id=account.id,
        id=str(uuid4()),
        created_at=datetime.now(UTC),
        **payload.model_dump(),
    )
    commit_new_trip(db, trip)
    return trip


@router.put("/from-assistant/{turn_id}", response_model=TripInfo)
def save_assistant_trip(turn_id: UUID, db: Db, account: CurrentAccount):
    account_id = account.id
    source_id = str(turn_id)
    query = select(Trip).where(
        Trip.account_id == account_id, Trip.assistant_turn_id == source_id
    )
    trip = db.scalar(query)
    if trip is not None:
        return trip
    itinerary = saved_itinerary(db, account_id, source_id)
    trip = Trip(
        account_id=account_id,
        id=str(uuid4()),
        created_at=datetime.now(UTC),
        title=itinerary.title,
        status="planned",
        assistant_turn_id=source_id,
    )
    try:
        commit_new_trip(db, trip)
    except IntegrityError:
        db.rollback()
        trip = db.scalar(query)
        if trip is None:
            raise
    return trip


@router.get("/{trip_id}/itinerary", response_model=Itinerary)
def trip_itinerary(trip_id: UUID, db: Db, account: CurrentAccount):
    trip = owned_trip(db, account.id, trip_id)
    if trip.assistant_turn_id is None:
        raise HTTPException(404, "Маршрут не найден.")
    return saved_itinerary(db, account.id, trip.assistant_turn_id)


def itinerary_place_ids(itinerary: Itinerary) -> set[str]:
    return {
        stop.place_id for day in itinerary.days for stop in day.stops if stop.place_id
    }


@router.get("/{trip_id}/route", response_model=TripRoute)
def trip_route(trip_id: UUID, db: Db, account: CurrentAccount):
    itinerary = trip_itinerary(trip_id, db, account)
    place_ids = itinerary_place_ids(itinerary)
    places = (
        db.scalars(select(Place).where(Place.id.in_(place_ids))) if place_ids else []
    )
    return TripRoute(
        itinerary=itinerary,
        places=[PlaceInfo.model_validate(place) for place in places],
    )


@router.patch("/{trip_id}", response_model=TripInfo)
def update_trip(trip_id: UUID, changes: TripChanges, db: Db, account: CurrentAccount):
    trip = owned_trip(db, account.id, trip_id)
    if changes.visited_place_ids:
        ids = set(changes.visited_place_ids)
        actual_places = set(db.scalars(select(Place.id).where(Place.id.in_(ids))))
        if (
            trip.assistant_turn_id is None
            or actual_places != ids
            or not ids.issubset(
                itinerary_place_ids(
                    saved_itinerary(db, account.id, trip.assistant_turn_id)
                )
            )
        ):
            raise HTTPException(422, "Можно отметить только места из маршрута поездки.")
        for place_id in sorted(ids):
            insert_once(
                db, Mark, {"account_id": account.id, "place_id": place_id}, "place_id"
            )
    if changes.details is not None:
        trip.title = changes.details.title
        trip.start_on = changes.details.start_on
        trip.end_on = changes.details.end_on
    if changes.status is not None:
        trip.status = changes.status
    db.commit()
    return trip
