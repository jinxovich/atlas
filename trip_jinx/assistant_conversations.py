from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .auth import CurrentAccount
from .db import Db
from .models import (
    AssistantConversation,
    AssistantConversationTurn,
    AssistantTurn,
    Trip,
    TripConversation,
)
from .trip_workspace import access_trip

router = APIRouter(prefix="/conversations")


class ConversationInfo(BaseModel):
    id: str | None
    title: str


def conversation_info(chat: AssistantConversation) -> ConversationInfo:
    return ConversationInfo(id=chat.id, title=chat.title or "Новый чат")


def check_conversation(
    db: Db, account_id: int, conversation_id: UUID | None
) -> str | None:
    if conversation_id is None:
        return None
    key = str(conversation_id)
    if db.get(AssistantConversation, (account_id, key)) is None:
        raise HTTPException(404, "Чат не найден.")
    return key


def conversation_trip(db: Db, account_id: int, chat_id: str | None) -> Trip | None:
    if chat_id is None:
        return None
    scope = db.scalar(
        select(TripConversation).where(
            TripConversation.account_id == account_id,
            TripConversation.conversation_id == chat_id,
        )
    )
    if scope is None:
        return None
    trip = access_trip(db, account_id, UUID(scope.trip_id)).trip
    if trip.account_id != scope.owner_id:
        raise HTTPException(404, "Поездка не найдена.")
    return trip


def conversation_turns(account_id: int, conversation_id: str | None):
    members = select(AssistantConversationTurn.turn_id).where(
        AssistantConversationTurn.account_id == account_id
    )
    if conversation_id is None:
        condition = AssistantTurn.id.not_in(members)
    else:
        condition = AssistantTurn.id.in_(
            members.where(AssistantConversationTurn.conversation_id == conversation_id)
        )
    return (
        select(AssistantTurn)
        .where(AssistantTurn.account_id == account_id, condition)
        .order_by(AssistantTurn.created_at.desc(), AssistantTurn.id.desc())
    )


def turn_conversation(db: Db, account_id: int, turn_id: str) -> str | None:
    member = db.get(AssistantConversationTurn, (account_id, turn_id))
    return member.conversation_id if member else None


def first_message_title(message: str) -> str:
    title = " ".join(message.split())
    return title if len(title) <= 68 else f"{title[:67].rstrip()}…"


@router.get("", response_model=list[ConversationInfo])
def list_conversations(db: Db, account: CurrentAccount):
    trip_chats = select(TripConversation.conversation_id).where(
        TripConversation.account_id == account.id
    )
    chats = db.scalars(
        select(AssistantConversation)
        .where(
            AssistantConversation.account_id == account.id,
            AssistantConversation.id.not_in(trip_chats),
        )
        .order_by(AssistantConversation.updated_at.desc(), AssistantConversation.id)
    )
    return [
        *(conversation_info(chat) for chat in chats),
        ConversationInfo(id=None, title="Основной чат"),
    ]


@router.post("", response_model=ConversationInfo, status_code=201)
def new_conversation(db: Db, account: CurrentAccount):
    chat = AssistantConversation(
        account_id=account.id, id=str(uuid4()), updated_at=datetime.now(UTC)
    )
    db.add(chat)
    db.commit()
    return conversation_info(chat)


@router.put("/trip/{trip_id}", response_model=ConversationInfo)
def open_trip_conversation(trip_id: UUID, db: Db, account: CurrentAccount):
    trip = access_trip(db, account.id, trip_id).trip
    key = (account.id, trip.account_id, trip.id)
    existing = db.get(TripConversation, key)
    if existing is not None:
        return ConversationInfo(id=existing.conversation_id, title=trip.title)
    chat_id = str(uuid4())
    title = trip.title
    db.add(
        AssistantConversation(
            account_id=account.id,
            id=chat_id,
            title=first_message_title(title),
            updated_at=datetime.now(UTC),
        )
    )
    try:
        db.flush()
        db.add(
            TripConversation(
                account_id=key[0],
                owner_id=key[1],
                trip_id=key[2],
                conversation_id=chat_id,
            )
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.get(TripConversation, key)
        if existing is None:
            raise
        chat_id = existing.conversation_id
    return ConversationInfo(id=chat_id, title=title)
