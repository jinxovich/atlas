from argparse import ArgumentParser
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import AfterValidator, BaseModel, ConfigDict, SecretStr
from sqlalchemy import select, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import CurrentAccount, is_owner, password_hasher
from .config import Settings
from .db import Db, make_engine
from .models import Account, AccountActivity
from .owner import ask_password

router = APIRouter(prefix="/api/accounts")
INVALID_USERNAME = "Укажи логин до 80 символов без пробелов по краям."


def restore_sqlite_timezone(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


AccountTimestamp = Annotated[datetime, AfterValidator(restore_sqlite_timezone)]


class NewAccount(BaseModel):
    username: str
    password: SecretStr


class AccountSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    username: str
    created_at: AccountTimestamp | None
    last_login_at: AccountTimestamp | None


class ActivitySummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    action: Literal["visit_added", "trip_created"]
    occurred_at: AccountTimestamp


class ActivityPage(BaseModel):
    events: list[ActivitySummary]
    next_before: int | None


def require_owner(account: CurrentAccount, request: Request) -> None:
    if not is_owner(account, request):
        raise HTTPException(403, "Раздел доступен только владельцу атласа.")


OwnerOnly = Annotated[None, Depends(require_owner)]


def valid_username(username: str) -> bool:
    return (
        1 <= len(username) <= 80
        and username == username.strip()
        and username.isprintable()
    )


def create_account(db: Session, username: str, password: str) -> Account:
    account = Account(
        username=username,
        password_hash=password_hasher.hash(password),
        created_at=datetime.now(UTC),
    )
    db.add(account)
    db.commit()
    return account


@router.get("", response_model=list[AccountSummary])
def list_accounts(db: Db, _owner: OwnerOnly):
    return db.scalars(select(Account).order_by(Account.username)).all()


@router.get("/activity", response_model=ActivityPage)
def list_activity(
    db: Db,
    _owner: OwnerOnly,
    before: Annotated[int | None, Query(ge=1, le=2_147_483_647)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
):
    activity = AccountActivity
    query = select(
        activity.id, Account.username, activity.action, activity.occurred_at
    ).join(Account, Account.id == activity.account_id)
    if before is not None:
        cursor = (
            select(activity.occurred_at, activity.id)
            .where(activity.id == before)
            .correlate(None)
            .scalar_subquery()
        )
        query = query.where(tuple_(activity.occurred_at, activity.id) < cursor)
    rows = db.execute(
        query.order_by(activity.occurred_at.desc(), activity.id.desc()).limit(limit + 1)
    ).all()
    return {
        "events": rows[:limit],
        "next_before": rows[limit - 1].id if len(rows) > limit else None,
    }


@router.post("", response_model=AccountSummary, status_code=201)
def add_account(payload: NewAccount, db: Db, _owner: OwnerOnly):
    if not valid_username(payload.username):
        raise HTTPException(422, INVALID_USERNAME)
    password = payload.password.get_secret_value()
    if not 12 <= len(password) <= 256:
        raise HTTPException(422, "Укажи пароль от 12 до 256 символов.")
    try:
        return create_account(db, payload.username, password)
    except IntegrityError:
        raise HTTPException(409, "Этот логин уже занят.") from None


def main() -> None:
    parser = ArgumentParser(
        description="Создаёт аккаунт с отдельным журналом Trip Jinx."
    )
    parser.add_argument("username")
    username = parser.parse_args().username
    if not valid_username(username):
        parser.error(INVALID_USERNAME)
    password = ask_password("Пароль нового аккаунта: ")
    engine = make_engine(Settings.from_environment())
    try:
        with Session(engine) as db:
            try:
                create_account(db, username, password)
            except IntegrityError:
                raise SystemExit(
                    "Не удалось добавить аккаунт. Проверь, свободен ли логин."
                ) from None
    finally:
        engine.dispose()
    print(f"Аккаунт {username} создан.")


if __name__ == "__main__":
    main()
