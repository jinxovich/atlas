from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import Engine, select
from starlette.middleware.gzip import GZipMiddleware

from . import (
    accounts,
    admin,
    assistant,
    auth,
    entry,
    flights,
    journal,
    profile,
    trip_documents,
    trip_workspace,
    trips,
)
from .config import Settings
from .db import Db, make_engine
from .models import Place


def create_app(
    settings: Settings | None = None, engine: Engine | None = None
) -> FastAPI:
    settings = settings or Settings.from_environment()
    app = FastAPI(title="Trip Jinx", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.engine = engine or make_engine(settings)
    app.state.login_attempts = auth.LoginAttempts()
    app.state.assistant_busy = set()
    app.add_middleware(GZipMiddleware, minimum_size=2048)

    @app.middleware("http")
    async def protect_requests(request: Request, call_next):
        origin = request.headers.get("origin")
        expected = settings.public_origin or str(request.base_url).rstrip("/")
        if (
            request.method not in ("GET", "HEAD", "OPTIONS")
            and origin
            and origin != expected
        ):
            return JSONResponse(
                {"detail": "Недопустимый источник запроса."}, status_code=403
            )
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    @app.get("/api/health")
    def health(db: Db):
        return {
            "status": "ok",
            "catalog": db.scalar(select(Place.id).limit(1)) is not None,
        }

    app.include_router(auth.router)
    app.include_router(accounts.router)
    app.include_router(admin.router)
    app.include_router(profile.router)
    app.include_router(journal.router)
    app.include_router(entry.router)
    app.include_router(entry.guest_router)
    app.include_router(flights.router)
    app.include_router(assistant.router)
    app.include_router(trips.router)
    app.include_router(trip_workspace.router)
    app.include_router(trip_documents.router)
    if settings.geography_directory.is_dir():
        app.mount(
            "/geo", StaticFiles(directory=settings.geography_directory), name="geo"
        )
    if settings.web_directory.is_dir():
        app.mount(
            "/", StaticFiles(directory=settings.web_directory, html=True), name="web"
        )
    return app


app = create_app()
