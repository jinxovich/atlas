from argparse import ArgumentParser
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, SecretStr, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import CurrentAccount, is_owner, password_hasher
from .config import Settings
from .db import Db, make_engine
from .models import Account
from .owner import ask_password

router = APIRouter(prefix="/api/accounts")
INVALID_USERNAME = "Укажи логин до 80 символов без пробелов по краям."


class NewAccount(BaseModel):
    username: str
    password: SecretStr


class AccountSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    username: str
    created_at: datetime | None
    last_login_at: datetime | None

    @field_validator("created_at", "last_login_at")
    @classmethod
    def restore_sqlite_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value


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
