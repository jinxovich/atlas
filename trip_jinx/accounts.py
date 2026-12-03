from argparse import ArgumentParser

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import password_hasher
from .config import Settings
from .db import make_engine
from .models import Account
from .owner import ask_password


def main() -> None:
    parser = ArgumentParser(
        description="Создаёт аккаунт с отдельным журналом Trip Jinx."
    )
    parser.add_argument("username")
    username = parser.parse_args().username
    if (
        not 1 <= len(username) <= 80
        or username != username.strip()
        or not username.isprintable()
    ):
        parser.error("Укажи логин до 80 символов без пробелов по краям.")
    password_hash = password_hasher.hash(ask_password("Пароль нового аккаунта: "))
    engine = make_engine(Settings.from_environment())
    try:
        with Session(engine) as db:
            db.add(Account(username=username, password_hash=password_hash))
            try:
                db.commit()
            except IntegrityError:
                raise SystemExit(
                    "Не удалось добавить аккаунт. Проверь, свободен ли логин."
                ) from None
    finally:
        engine.dispose()
    print(f"Аккаунт {username} создан.")


if __name__ == "__main__":
    main()
