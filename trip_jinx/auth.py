from collections import OrderedDict
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from secrets import compare_digest, token_urlsafe
from threading import Lock
from time import monotonic

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from .db import Db
from .models import LoginSession

COOKIE = "trip_jinx_session"
SESSION_LIFETIME = timedelta(days=30)
password_hasher = PasswordHasher()
router = APIRouter(prefix="/api/auth")


class LoginAttempts:
    def __init__(self):
        self.entries: OrderedDict[str, tuple[float, int]] = OrderedDict()
        self.lock = Lock()

    def check(self, address: str) -> None:
        now = monotonic()
        with self.lock:
            start, count = self.entries.pop(address, (now, 0))
            if now - start >= 300:
                start, count = now, 0
            self.entries[address] = (start, count + 1)
            if len(self.entries) > 2048:
                self.entries.popitem(last=False)
        if count >= 8:
            raise HTTPException(
                429, "Слишком много попыток. Попробуй через несколько минут."
            )

    def clear(self, address: str) -> None:
        with self.lock:
            self.entries.pop(address, None)


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=256)


def token_hash(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def require_owner(request: Request, db: Db) -> str:
    token = request.cookies.get(COOKIE)
    if not token or len(token) != 43:
        raise HTTPException(401, "Войди в журнал.")
    session = db.scalar(
        select(LoginSession).where(
            LoginSession.token_hash == token_hash(token),
            LoginSession.expires_at > datetime.now(UTC),
        )
    )
    if session is None:
        raise HTTPException(401, "Войди в журнал.")
    return request.app.state.settings.owner_username


@router.post("/login")
def login(payload: Credentials, request: Request, response: Response, db: Db):
    settings = request.app.state.settings
    attempts = request.app.state.login_attempts
    address = request.client.host if request.client else "unknown"
    attempts.check(address)
    valid_password = False
    if settings.owner_password_hash:
        try:
            valid_password = password_hasher.verify(
                settings.owner_password_hash, payload.password
            )
        except (InvalidHashError, VerificationError):
            pass
    valid_name = compare_digest(
        payload.username.encode(), settings.owner_username.encode()
    )
    if not (valid_name and valid_password):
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
        LoginSession(token_hash=token_hash(token), expires_at=now + SESSION_LIFETIME)
    )
    db.commit()
    attempts.clear(address)
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(SESSION_LIFETIME.total_seconds()),
        httponly=True,
        secure=settings.secure_cookie,
        samesite="strict",
    )
    return {"username": settings.owner_username}


@router.get("/session")
def session(request: Request, db: Db):
    return {"username": require_owner(request, db)}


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
