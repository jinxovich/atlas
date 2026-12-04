from collections import OrderedDict
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from math import ceil
from secrets import token_urlsafe
from threading import Lock
from time import monotonic
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, or_, select, update

from .db import Db
from .models import Account, LoginSession

COOKIE = "trip_jinx_session"
SESSION_LIFETIME = timedelta(days=30)
password_hasher = PasswordHasher()
dummy_password_hash = password_hasher.hash(token_urlsafe(32))
router = APIRouter(prefix="/api/auth")


class LoginAttempts:
    window = 300
    address_limit = 8
    username_limit = 5
    capacity = 2048

    def __init__(self):
        self.addresses: OrderedDict[str, tuple[float, int]] = OrderedDict()
        self.usernames: OrderedDict[str, tuple[float, int]] = OrderedDict()
        self.lock = Lock()

    def _record(
        self,
        entries: OrderedDict[str, tuple[float, int]],
        key: str,
        limit: int,
        now: float,
    ) -> None:
        deadline, count = entries.get(key, (0.0, 0))
        if deadline <= now:
            deadline, count = now + self.window, 0
        if count >= limit:
            raise HTTPException(
                429,
                "Слишком много попыток входа. Попробуй через несколько минут.",
                headers={"Retry-After": str(ceil(deadline - now))},
            )
        entries[key] = (deadline, count + 1)
        entries.move_to_end(key)
        if len(entries) > self.capacity:
            entries.popitem(last=False)

    def check(self, address: str, username: str) -> None:
        with self.lock:
            now = monotonic()
            self._record(self.addresses, address, self.address_limit, now)
            self._record(self.usernames, username, self.username_limit, now)

    def clear(self, username: str) -> None:
        with self.lock:
            self.usernames.pop(username, None)


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=256)


def token_hash(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def require_account(request: Request, db: Db) -> Account:
    token = request.cookies.get(COOKIE)
    if not token or len(token) != 43:
        raise HTTPException(401, "Войди в журнал.")
    account = db.scalar(
        select(Account)
        .join(LoginSession)
        .where(
            LoginSession.token_hash == token_hash(token),
            LoginSession.expires_at > datetime.now(UTC),
        )
    )
    if account is None:
        raise HTTPException(401, "Войди в журнал.")
    return account


CurrentAccount = Annotated[Account, Depends(require_account)]


def require_admin(account: CurrentAccount) -> None:
    if not account.is_admin:
        raise HTTPException(403, "Раздел доступен только администратору.")


AdminOnly = Annotated[None, Depends(require_admin)]


@router.post("/login")
def login(payload: Credentials, request: Request, response: Response, db: Db):
    settings = request.app.state.settings
    attempts = request.app.state.login_attempts
    address = request.client.host if request.client else "unknown"
    attempts.check(address, payload.username)
    account = db.scalar(select(Account).where(Account.username == payload.username))
    account_hash = account.password_hash if account else None
    if account and account.is_admin and account_hash is None:
        account_hash = settings.owner_password_hash
    try:
        valid_password = password_hasher.verify(
            account_hash or dummy_password_hash, payload.password
        )
    except (InvalidHashError, VerificationError):
        valid_password = False
    if account is None or not account_hash or not valid_password:
        raise HTTPException(401, "Проверь логин и пароль.")

    now = datetime.now(UTC)
    token = token_urlsafe(32)
    old_token = request.cookies.get(COOKIE, "")
    db.execute(delete(LoginSession).where(LoginSession.expires_at <= now))
    if len(old_token) == 43:
        db.execute(
            delete(LoginSession).where(LoginSession.token_hash == token_hash(old_token))
        )
    db.add(
        LoginSession(
            token_hash=token_hash(token),
            account_id=account.id,
            expires_at=now + SESSION_LIFETIME,
        )
    )
    db.execute(
        update(Account)
        .where(
            Account.id == account.id,
            or_(Account.last_login_at.is_(None), Account.last_login_at < now),
        )
        .values(last_login_at=now),
        execution_options={"synchronize_session": False},
    )
    db.commit()
    attempts.clear(payload.username)
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(SESSION_LIFETIME.total_seconds()),
        httponly=True,
        secure=settings.secure_cookie,
        samesite="strict",
    )
    return session(account)


@router.get("/session")
def session(account: CurrentAccount):
    return {
        "username": account.username,
        "can_manage_accounts": account.is_admin,
    }


@router.post("/logout", status_code=204)
def logout(request: Request, db: Db):
    token = request.cookies.get(COOKIE, "")
    if len(token) == 43:
        db.execute(
            delete(LoginSession).where(LoginSession.token_hash == token_hash(token))
        )
        db.commit()
    response = Response(status_code=204)
    response.delete_cookie(
        COOKIE,
        secure=request.app.state.settings.secure_cookie,
        httponly=True,
        samesite="strict",
    )
    return response
