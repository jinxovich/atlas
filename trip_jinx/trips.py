from datetime import UTC, date, datetime
from typing import Annotated, Literal, Self
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, StringConstraints, model_validator
from sqlalchemy import and_, or_, select
from sqlalchemy.exc import IntegrityError

from .assistant_tools import Itinerary, RouteOption
from .auth import CurrentAccount
from .db import Db
from .models import AccountActivity, AssistantTurn, Trip, TripMember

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
    route_option: int
    role: Literal["owner", "editor", "viewer"] = "owner"


class TripChanges(BaseModel):
    details: TripDetails | None = None
    status: TripStatus | None = None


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


def saved_route(db: Db, account_id: int, turn_id: str, option: int) -> RouteOption:
    turn = db.get(AssistantTurn, (account_id, turn_id))
    options = turn.reply.get("route_options", []) if turn else []
    if not 1 <= option <= len(options):
        raise HTTPException(404, "Вариант маршрута не найден.")
    return RouteOption.model_validate(options[option - 1])


@router.get("", response_model=list[TripInfo])
def list_trips(db: Db, account: CurrentAccount):
    trips = db.execute(
        select(Trip, TripMember.role)
        .outerjoin(
            TripMember,
            and_(
                TripMember.owner_id == Trip.account_id,
                TripMember.trip_id == Trip.id,
                TripMember.account_id == account.id,
            ),
        )
        .where(or_(Trip.account_id == account.id, TripMember.account_id == account.id))
        .order_by(Trip.created_at.desc(), Trip.id)
    )
    return [
        TripInfo.model_validate(trip).model_copy(update={"role": role or "owner"})
        for trip, role in trips
    ]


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
def save_assistant_trip(
    turn_id: UUID,
    db: Db,
    account: CurrentAccount,
    option: Annotated[int, Query(ge=0, le=3)] = 0,
):
    account_id = account.id
    source_id = str(turn_id)
    query = select(Trip).where(
        Trip.account_id == account_id,
        Trip.assistant_turn_id == source_id,
        Trip.route_option == option,
    )
    trip = db.scalar(query)
    if trip is not None:
        return trip
    if option:
        route = saved_route(db, account_id, source_id, option)
        first_leg = route.directions[0].legs[0]
        last_leg = route.directions[-1].legs[-1]
        start_on = first_leg.departure_on
        end_on = last_leg.arrival_at.date() if last_leg.arrival_at else None
        if start_on and end_on and end_on < start_on:
            end_on = None
        title = route.title
    else:
        start_on = end_on = None
        title = saved_itinerary(db, account_id, source_id).title
    trip = Trip(
        account_id=account_id,
        id=str(uuid4()),
        created_at=datetime.now(UTC),
        title=title,
        start_on=start_on,
        end_on=end_on,
        status="planned",
        assistant_turn_id=source_id,
        route_option=option,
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
    if trip.route_option:
        return saved_route(
            db, account.id, trip.assistant_turn_id, trip.route_option
        ).itinerary()
    return saved_itinerary(db, account.id, trip.assistant_turn_id)


@router.get("/{trip_id}/route", response_model=RouteOption)
def trip_route(trip_id: UUID, db: Db, account: CurrentAccount):
    trip = owned_trip(db, account.id, trip_id)
    if not trip.assistant_turn_id or not trip.route_option:
        raise HTTPException(404, "Вариант маршрута не найден.")
    return saved_route(db, account.id, trip.assistant_turn_id, trip.route_option)


@router.patch("/{trip_id}", response_model=TripInfo)
def update_trip(trip_id: UUID, changes: TripChanges, db: Db, account: CurrentAccount):
    trip = owned_trip(db, account.id, trip_id)
    if changes.details is not None:
        trip.title = changes.details.title
        trip.start_on = changes.details.start_on
        trip.end_on = changes.details.end_on
    if changes.status is not None:
        trip.status = changes.status
    db.commit()
    return trip
