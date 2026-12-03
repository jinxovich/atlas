from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import select

from .auth import CurrentAccount
from .db import Db
from .models import AssistantConversation, AssistantConversationTurn, AssistantTurn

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
    chats = db.scalars(
        select(AssistantConversation)
        .where(AssistantConversation.account_id == account.id)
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
