from datetime import date, timedelta
from itertools import pairwise
from secrets import token_urlsafe
from typing import Annotated, Literal, NamedTuple, Self
from uuid import UUID, uuid4, uuid5

from fastapi import APIRouter, HTTPException, Response
from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)
from sqlalchemy import and_, delete, or_, select, update

from .assistant_tools import Itinerary, RouteLeg, RouteOption, TransportLeg
from .auth import CurrentAccount, token_hash
from .db import Db
from .entry import entry_catalog, entry_today
from .models import (
    Account,
    AssistantConversationTurn,
    Place,
    Trip,
    TripConversation,
    TripDocument,
    TripMember,
)
from .trips import saved_itinerary, saved_route

router = APIRouter(prefix="/api/trips")
Role = Literal["owner", "editor", "viewer"]
MemberRole = Literal["editor", "viewer"]
Kind = Literal[
    "stop", "stay", "flight", "train", "car", "bus", "ferry", "walk", "other"
]
Label = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
]
PlaceId = Annotated[str, Field(max_length=64)]
MAX_ITEMS = 21 * 8 * 6


class Booking(BaseModel):
    provider: Annotated[str, Field(max_length=120)] = ""
    reference: Annotated[str, Field(max_length=120)] = ""
    address: Annotated[str, Field(max_length=240)] = ""
    note: Annotated[str, Field(max_length=460)] = ""


class ItemDraft(BaseModel):
    kind: Kind
    title: Label
    day: date | None = None
    start_at: AwareDatetime | None = None
    end_at: AwareDatetime | None = None
    origin: Annotated[str, Field(max_length=120)] = ""
    destination: Annotated[str, Field(max_length=120)] = ""
    place_id: PlaceId | None = None
    detail: Annotated[str, Field(max_length=460)] = ""

    @model_validator(mode="after")
    def dates_match(self) -> Self:
        if self.start_at and self.end_at and self.end_at < self.start_at:
            raise ValueError("Прибытие должно быть позже отправления.")
        return self


class TripItem(ItemDraft):
    id: UUID
    origin_id: PlaceId | None = None
    source_url: str | None = None
    schedule_on_date: bool = False
    changed: bool = False
    booking: Booking | None = None


class DocumentInfo(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    item_id: str
    name: str
    size: int


class Workspace(BaseModel):
    role: Role
    revision: int
    items: list[TripItem]
    documents: list[DocumentInfo]
    checks: list[str]
    shared: bool


class PlanChange(BaseModel):
    revision: Annotated[int, Field(ge=0)]
    action: Literal["save", "booking", "up", "down", "remove", "replace", "add_plan"]
    item_id: UUID | None = None
    item: ItemDraft | None = None
    booking: Booking | None = None
    turn_id: UUID | None = None
    option: Annotated[int | None, Field(ge=0, le=3)] = None


class MemberInput(BaseModel):
    username: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
    ]
    role: MemberRole


class ShareLink(BaseModel):
    token: str


class SharedItem(BaseModel):
    kind: Kind
    title: str
    day: date | None
    start_at: AwareDatetime | None
    end_at: AwareDatetime | None
    origin: str
    destination: str


class SharedTrip(BaseModel):
    title: str
    start_on: date | None
    end_on: date | None
    items: list[SharedItem]


class TripAccess(NamedTuple):
    trip: Trip
    role: Role


def access_trip(
    db: Db, account_id: int, trip_id: UUID, *, write: bool = False, owner: bool = False
) -> TripAccess:
    membership = TripMember.account_id == account_id
    query = (
        select(Trip, TripMember.role)
        .outerjoin(
            TripMember,
            and_(
                TripMember.owner_id == Trip.account_id,
                TripMember.trip_id == Trip.id,
                membership,
            ),
        )
        .where(Trip.id == str(trip_id), or_(Trip.account_id == account_id, membership))
    )
    if write or owner:
        query = query.with_for_update(of=Trip)
    row = db.execute(query).one_or_none()
    if not row:
        raise HTTPException(404, "Поездка не найдена.")
    trip, membership_role = row
    role = "owner" if trip.account_id == account_id else membership_role
    if write and role != "owner":
        role = db.scalar(
            select(TripMember.role).where(
                TripMember.owner_id == trip.account_id,
                TripMember.trip_id == trip.id,
                membership,
            )
        )
        if role is None:
            raise HTTPException(404, "Поездка не найдена.")
    if (owner and role != "owner") or (write and role == "viewer"):
        raise HTTPException(403, "У тебя доступ только к просмотру.")
    return TripAccess(trip, role)


def schedule_id(namespace: UUID, position: int) -> UUID:
    return uuid5(namespace, str(position))


def imported_leg(leg: TransportLeg, item_id: UUID, day: date | None) -> TripItem:
    if isinstance(leg, RouteLeg):
        start, end = leg.departure_at, leg.arrival_at
    else:
        start = end = None
    return TripItem(
        id=item_id,
        kind=leg.mode,
        title=leg.destination,
        day=leg.departure_on or day,
        start_at=start,
        end_at=end,
        origin=leg.origin,
        destination=leg.destination,
        detail=leg.detail,
        origin_id=leg.origin_id,
        place_id=leg.destination_id,
        source_url=leg.source_url,
        schedule_on_date=leg.schedule_on_date,
    )


def import_plan(
    plan: Itinerary | RouteOption, namespace: UUID, start_on: date | None
) -> list[TripItem]:
    if isinstance(plan, RouteOption):
        return [
            imported_leg(leg, schedule_id(namespace, index), None)
            for index, leg in enumerate(
                leg for direction in plan.directions for leg in direction.legs
            )
        ]
    items = []
    for index, day in enumerate(plan.days):
        date_on = start_on + timedelta(days=index) if start_on else None
        for stop in day.stops:
            for leg in stop.transfers:
                items.append(
                    imported_leg(leg, schedule_id(namespace, len(items)), date_on)
                )
            items.append(
                TripItem(
                    id=schedule_id(namespace, len(items)),
                    kind="stop",
                    title=stop.name,
                    day=date_on,
                    detail=stop.detail,
                    place_id=stop.place_id,
                )
            )
    return items


def trip_items(db: Db, trip: Trip) -> list[TripItem]:
    if trip.workspace is not None:
        return [TripItem.model_validate(item) for item in trip.workspace]
    if not trip.assistant_turn_id:
        return []
    if trip.route_option:
        plan = saved_route(
            db, trip.account_id, trip.assistant_turn_id, trip.route_option
        )
    else:
        plan = saved_itinerary(db, trip.account_id, trip.assistant_turn_id)
    return import_plan(plan, UUID(trip.id), trip.start_on)


def new_assistant_items(
    db: Db, trip: Trip, account_id: int, turn_id: UUID, option: int
) -> list[TripItem]:
    turn_ref = db.get(AssistantConversationTurn, (account_id, str(turn_id)))
    chat_ref = db.get(TripConversation, (account_id, trip.account_id, trip.id))
    if (
        not turn_ref
        or not chat_ref
        or turn_ref.conversation_id != chat_ref.conversation_id
    ):
        raise HTTPException(404, "План из чата этой поездки не найден.")
    if option:
        plan = saved_route(db, account_id, str(turn_id), option)
    else:
        plan = saved_itinerary(db, account_id, str(turn_id))
    return import_plan(
        plan, uuid5(UUID(trip.id), f"assistant:{turn_id}:{option}"), trip.start_on
    )


def item_index(items: list[TripItem], item_id: UUID | None) -> int:
    for index, item in enumerate(items):
        if item.id == item_id:
            return index
    raise HTTPException(404, "Участок маршрута не найден.")


def workspace_checks(
    db: Db, trip: Trip, items: list[TripItem], account: Account
) -> list[str]:
    notes = []
    for item in items:
        if item.changed and item.kind in ("flight", "train", "bus", "ferry"):
            notes.append(f"{item.title} — сверь расписание и билет после изменения.")
        on = item.start_at.date() if item.start_at else item.day
        if on and (
            (trip.start_on and on < trip.start_on) or (trip.end_on and on > trip.end_on)
        ):
            notes.append(f"{item.title} — дата участка за пределами дат поездки.")
    transfers = [item for item in items if item.kind not in ("stop", "stay")]
    for previous, onward in pairwise(transfers):
        if not (
            previous.end_at and onward.start_at and (previous.changed or onward.changed)
        ):
            continue
        minutes = int((onward.start_at - previous.end_at).total_seconds() // 60)
        if minutes < 0:
            notes.append(
                f"{onward.title} — отправление раньше прибытия предыдущего участка."
            )
        elif minutes < 120 and "flight" in (previous.kind, onward.kind):
            notes.append(
                f"{onward.title} — между участками {minutes} мин. Проверь запас на пересадку."
            )

    affected = [item for item in transfers if item.changed and item.place_id]
    if any(
        item.changed and item.destination and not item.place_id for item in transfers
    ):
        notes.append(
            "Выбери пункт назначения из Атласа, чтобы сверить условия въезда и транзита."
        )
    if affected and not account.passport_country:
        notes.append(
            "Укажи страну паспорта в профиле, чтобы проверить въезд после изменения."
        )
    elif affected:
        for item in affected[:12]:
            place = db.get(Place, item.place_id)
            country_id = (
                place.country_id if place and place.kind != "country" else item.place_id
            )
            origin = db.get(Place, item.origin_id) if item.origin_id else None
            if not country_id or (
                origin and country_id in (origin.id, origin.country_id)
            ):
                continue
            on = item.end_at.date() if item.end_at else item.day
            rules = entry_catalog(account.passport_country, entry_today(), on)
            rule = rules.records.get(country_id)
            if rule and rule.verified:
                notes.append(f"{item.title} — проверь условия въезда: {rule.summary}")
            else:
                notes.append(
                    f"{item.title} — перепроверь въезд и транзит по официальным источникам."
                )
    return list(dict.fromkeys(notes))


def ready_documents(db: Db, trip: Trip):
    return select(TripDocument).where(
        TripDocument.owner_id == trip.account_id,
        TripDocument.trip_id == trip.id,
        TripDocument.ready,
    )


def workspace_view(
    db: Db, access: TripAccess, account: Account, items: list[TripItem]
) -> Workspace:
    trip, role = access
    return Workspace(
        role=role,
        revision=trip.workspace_version,
        items=items,
        documents=list(db.scalars(ready_documents(db, trip))),
        checks=workspace_checks(db, trip, items, account),
        shared=bool(trip.share_hash),
    )


@router.get("/{trip_id}/workspace", response_model=Workspace)
def get_workspace(trip_id: UUID, db: Db, account: CurrentAccount):
    access = access_trip(db, account.id, trip_id)
    return workspace_view(db, access, account, trip_items(db, access.trip))


@router.patch("/{trip_id}/workspace", response_model=Workspace)
def change_workspace(
    trip_id: UUID, change: PlanChange, db: Db, account: CurrentAccount
):
    access = access_trip(db, account.id, trip_id, write=True)
    trip = access.trip
    if change.revision != trip.workspace_version:
        raise HTTPException(409, "План уже изменился. Обнови поездку и повтори правку.")
    items = trip_items(db, trip)
    index = item_index(items, change.item_id) if change.item_id else len(items)
    if change.action == "add_plan" and change.turn_id is not None:
        proposed = new_assistant_items(
            db, trip, account.id, change.turn_id, change.option or 0
        )
        current_ids = {item.id for item in items}
        additions = [item for item in proposed if item.id not in current_ids]
        if not additions:
            return workspace_view(db, access, account, items)
        if len(items) + len(additions) > MAX_ITEMS:
            raise HTTPException(422, "В поездке больше нет места для новых участков.")
        items.extend(additions)
    elif change.action == "save" and change.item:
        if change.item.place_id and db.get(Place, change.item.place_id) is None:
            raise HTTPException(422, "Место не найдено в Атласе.")
        if index == len(items):
            if len(items) >= MAX_ITEMS:
                raise HTTPException(
                    422, "В поездке больше нет места для новых участков."
                )
            items.append(TripItem(id=uuid4(), changed=True, **change.item.model_dump()))
        else:
            old = items[index]
            changes = change.item.model_dump()
            schedule_changed = any(
                getattr(old, field) != value
                for field, value in changes.items()
                if field != "detail"
            )
            if schedule_changed:
                changes.update(changed=True, schedule_on_date=False, source_url=None)
                if old.origin != change.item.origin:
                    changes["origin_id"] = None
            items[index] = old.model_copy(update=changes)
    elif index >= len(items):
        raise HTTPException(422, "Укажи участок маршрута.")
    elif change.action == "replace" and change.turn_id is not None and change.option:
        option = saved_route(db, account.id, str(change.turn_id), change.option)
        if len(option.directions) != 1:
            raise HTTPException(
                422, "Для замены участка выбери способ добраться в одну сторону."
            )
        old = items[index]
        legs = option.directions[0].legs
        if len(items) - 1 + len(legs) > MAX_ITEMS:
            raise HTTPException(422, "В поездке больше нет места для новых участков.")
        replacements = [
            imported_leg(leg, old.id if number == 0 else uuid4(), old.day)
            for number, leg in enumerate(legs)
        ]
        for item in replacements:
            item.changed = True
        replacements[0].booking = old.booking
        items[index : index + 1] = replacements
    elif change.action == "booking":
        items[index].booking = change.booking
    elif change.action == "remove":
        db.execute(
            delete(TripDocument).where(
                TripDocument.owner_id == trip.account_id,
                TripDocument.trip_id == trip.id,
                TripDocument.item_id == str(items.pop(index).id),
            )
        )
    elif change.action in ("up", "down"):
        target = index + (-1 if change.action == "up" else 1)
        if 0 <= target < len(items):
            item = items.pop(index)
            item.changed = True
            items.insert(target, item)
    else:
        raise HTTPException(422, "Проверь данные участка.")

    updated = db.execute(
        update(Trip)
        .where(
            Trip.account_id == trip.account_id,
            Trip.id == trip.id,
            Trip.workspace_version == change.revision,
        )
        .values(
            workspace_version=change.revision + 1,
            workspace=[item.model_dump(mode="json") for item in items],
        )
    )
    if not updated.rowcount:
        db.rollback()
        raise HTTPException(409, "План уже изменился. Обнови поездку и повтори правку.")
    db.commit()
    return workspace_view(db, access, account, items)


@router.get("/{trip_id}/members", response_model=list[MemberInput])
def members(trip_id: UUID, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id, owner=True).trip
    return [
        MemberInput(username=username, role=role)
        for username, role in db.execute(
            select(Account.username, TripMember.role)
            .join(TripMember, TripMember.account_id == Account.id)
            .where(
                TripMember.owner_id == trip.account_id, TripMember.trip_id == trip.id
            )
            .order_by(Account.username)
        )
    ]


@router.put("/{trip_id}/members", response_model=MemberInput)
def put_member(trip_id: UUID, payload: MemberInput, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id, owner=True).trip
    member = db.scalar(select(Account).where(Account.username == payload.username))
    if member is None or member.id == account.id:
        raise HTTPException(404, "Укажи логин другого пользователя Атласа.")
    entry = db.get(TripMember, (trip.account_id, trip.id, member.id))
    if entry is None:
        db.add(
            TripMember(
                owner_id=trip.account_id,
                trip_id=trip.id,
                account_id=member.id,
                role=payload.role,
            )
        )
    else:
        entry.role = payload.role
    db.commit()
    return payload


@router.delete("/{trip_id}/members/{username}", status_code=204)
def remove_member(trip_id: UUID, username: str, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id, owner=True).trip
    account_id = (
        select(Account.id).where(Account.username == username).scalar_subquery()
    )
    db.execute(
        delete(TripMember).where(
            TripMember.owner_id == trip.account_id,
            TripMember.trip_id == trip.id,
            TripMember.account_id == account_id,
        )
    )
    db.commit()
    return Response(status_code=204)


@router.put("/{trip_id}/share", response_model=ShareLink)
def share_trip(trip_id: UUID, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id, owner=True).trip
    token = token_urlsafe(32)
    trip.share_hash = token_hash(token)
    db.commit()
    return ShareLink(token=token)


@router.delete("/{trip_id}/share", status_code=204)
def revoke_share(trip_id: UUID, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id, owner=True).trip
    trip.share_hash = None
    db.commit()
    return Response(status_code=204)


@router.post("/shared", response_model=SharedTrip)
def shared_trip(link: ShareLink, db: Db):
    trip = (
        db.scalar(select(Trip).where(Trip.share_hash == token_hash(link.token)))
        if len(link.token) == 43
        else None
    )
    if not trip:
        raise HTTPException(404, "Ссылка на поездку недействительна.")
    return SharedTrip(
        title=trip.title,
        start_on=trip.start_on,
        end_on=trip.end_on,
        items=[
            SharedItem.model_validate(item.model_dump())
            for item in trip_items(db, trip)
        ],
    )
