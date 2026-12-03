from getpass import getpass

from .auth import password_hasher


def ask_password(prompt: str) -> str:
    password = getpass(prompt)
    if len(password) < 12 or len(password) > 256:
        raise SystemExit("Укажи от 12 до 256 символов.")
    if getpass("Повтори пароль: ") != password:
        raise SystemExit("Пароли различаются.")
    return password


def main() -> None:
    print(password_hasher.hash(ask_password("Пароль владельца: ")))


if __name__ == "__main__":
    main()
