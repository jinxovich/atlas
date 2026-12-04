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
    geoapify_api_key: str = field(default="", repr=False)
    openai_api_key: str = field(default="", repr=False)
    openai_model: str = "gpt-5.4-mini"
    selectel_api_key: str = field(default="", repr=False)
    selectel_model: str = "deepseek/deepseek-v4.1-flash-1017"
    browser_socket: str = ""

    @property
    def assistant_enabled(self) -> bool:
        return bool(self.selectel_api_key or self.openai_api_key)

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
            geoapify_api_key=environ.get("GEOAPIFY_API_KEY", "").strip(),
            openai_api_key=environ.get("OPENAI_API_KEY", "").strip(),
            openai_model=environ.get("OPENAI_MODEL", cls.openai_model).strip()
            or cls.openai_model,
            selectel_api_key=environ.get("SELECTEL_API_KEY", "").strip(),
            selectel_model=environ.get("SELECTEL_MODEL", cls.selectel_model).strip()
            or cls.selectel_model,
            browser_socket=environ.get("BROWSER_SOCKET", "").strip(),
        )
