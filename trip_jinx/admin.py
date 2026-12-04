from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, ValidationError
from sqlalchemy import func, select

from .accounts import AccountTimestamp
from .assistant_metrics import ReplyMetrics
from .auth import AdminOnly
from .db import Db
from .models import (
    Account,
    AssistantConversation,
    AssistantTurn,
    Bookmark,
    LoginSession,
    Mark,
    Place,
    Trip,
    Visit,
)

router = APIRouter(prefix="/api/admin")


class AccountUsage(BaseModel):
    username: str
    marks: int
    bookmarks: int
    visits: int
    trips: int
    assistant_replies: int
    active_sessions: int


class AssistantUsage(BaseModel):
    replies: int = 0
    timed_replies: int = 0
    average_ms: int | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    replies_with_tokens: int = 0
    partial_token_replies: int = 0
    tool_calls: int = 0


class Integrations(BaseModel):
    assistant: Literal["Selectel", "OpenAI"] | None
    assistant_model: str | None
    flight_prices: bool
    driving_estimates: bool
    browser_reader: bool


class Overview(BaseModel):
    updated_at: AccountTimestamp
    accounts: list[AccountUsage]
    accounts_logged_in_30d: int
    places: dict[str, int]
    planned_trips: int
    completed_trips: int
    assistant_chats: int
    assistant_30d: AssistantUsage
    integrations: Integrations


def account_count(model, *conditions):
    return (
        select(func.count())
        .where(model.account_id == Account.id, *conditions)
        .correlate(Account)
        .scalar_subquery()
    )


def assistant_usage(db: Db, since: datetime) -> AssistantUsage:
    usage = AssistantUsage()
    elapsed_ms = 0
    rows = db.scalars(
        select(AssistantTurn.reply["metrics"])
        .where(AssistantTurn.created_at >= since)
        .execution_options(yield_per=500)
    )
    for row in rows:
        usage.replies += 1
        if row is None:
            continue
        try:
            metrics = ReplyMetrics.model_validate(row)
        except ValidationError:
            continue
        elapsed_ms += metrics.elapsed_ms
        usage.timed_replies += 1
        usage.tool_calls += len(metrics.tools)
        usage.partial_token_replies += int(metrics.partial_tokens)
        if metrics.tokens:
            usage.replies_with_tokens += 1
            usage.input_tokens += metrics.tokens.input_tokens
            usage.output_tokens += metrics.tokens.output_tokens
    if usage.timed_replies:
        usage.average_ms = round(elapsed_ms / usage.timed_replies)
    return usage


@router.get("/overview", response_model=Overview)
def overview(db: Db, request: Request, _admin: AdminOnly):
    now = datetime.now(UTC)
    since = now - timedelta(days=30)
    accounts = db.execute(
        select(
            Account.username,
            account_count(Mark).label("marks"),
            account_count(Bookmark).label("bookmarks"),
            account_count(Visit).label("visits"),
            account_count(Trip).label("trips"),
            account_count(AssistantTurn).label("assistant_replies"),
            account_count(LoginSession, LoginSession.expires_at > now).label(
                "active_sessions"
            ),
        ).order_by(Account.username)
    ).mappings()
    places = dict(
        db.execute(select(Place.kind, func.count()).group_by(Place.kind)).all()
    )
    trips = dict(
        db.execute(select(Trip.status, func.count()).group_by(Trip.status)).all()
    )

    settings = request.app.state.settings
    provider = None
    model = None
    if settings.selectel_api_key:
        provider, model = "Selectel", settings.selectel_model
    elif settings.openai_api_key:
        provider, model = "OpenAI", settings.openai_model
    return {
        "updated_at": now,
        "accounts": list(accounts),
        "accounts_logged_in_30d": db.scalar(
            select(func.count())
            .select_from(Account)
            .where(Account.last_login_at >= since)
        ),
        "places": places,
        "planned_trips": trips.get("planned", 0),
        "completed_trips": trips.get("completed", 0),
        "assistant_chats": db.scalar(
            select(func.count()).select_from(AssistantConversation)
        ),
        "assistant_30d": assistant_usage(db, since),
        "integrations": {
            "assistant": provider,
            "assistant_model": model,
            "flight_prices": bool(settings.travelpayouts_api_token),
            "driving_estimates": bool(settings.geoapify_api_key),
            "browser_reader": bool(settings.browser_socket),
        },
    }
