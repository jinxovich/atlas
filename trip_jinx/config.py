from dataclasses import dataclass, field
from os import environ
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    database_url: str = "sqlite:///./data/trip-jinx.sqlite3"
    owner_username: str = "jinx"
    owner_password_hash: str = ""
    public_origin: str = ""
    secure_cookie: bool = False
    web_directory: Path = Path("web/dist")
    geography_directory: Path = Path("data/geography")
    travelpayouts_api_token: str = field(default="", repr=False)

    @classmethod
    def from_environment(cls) -> "Settings":
        return cls(
            database_url=environ.get("DATABASE_URL", cls.database_url),
            owner_username=environ.get("OWNER_USERNAME", cls.owner_username),
            owner_password_hash=environ.get("OWNER_PASSWORD_HASH", ""),
            public_origin=environ.get("PUBLIC_ORIGIN", "").rstrip("/"),
            secure_cookie=environ.get("COOKIE_SECURE", "false").lower() == "true",
            web_directory=Path(environ.get("WEB_DIRECTORY", cls.web_directory)),
            geography_directory=Path(
                environ.get("GEOGRAPHY_DIRECTORY", cls.geography_directory)
            ),
            travelpayouts_api_token=environ.get("TRAVELPAYOUTS_API_TOKEN", "").strip(),
        )
