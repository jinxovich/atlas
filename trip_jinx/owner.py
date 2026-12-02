from getpass import getpass

from .auth import password_hasher


def main() -> None:
    password = getpass("Пароль владельца: ")
    if len(password) < 12 or len(password) > 256:
        raise SystemExit("Укажи от 12 до 256 символов.")
    if getpass("Повтори пароль: ") != password:
        raise SystemExit("Пароли различаются.")
    print(password_hasher.hash(password))


if __name__ == "__main__":
    main()
