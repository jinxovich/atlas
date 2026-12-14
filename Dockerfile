FROM docker.io/library/python:3.12-slim-bookworm AS dependencies
WORKDIR /app
RUN python -m pip install --no-cache-dir uv==0.13.10
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --locked --no-dev --no-install-project --no-cache
COPY web/dist/ web/dist/
COPY data/geography/ data/geography/
RUN chmod -R a+rX web/dist data/geography

FROM docker.io/library/python:3.12-slim-bookworm
WORKDIR /app
ENV PATH="/app/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY --from=dependencies /app/.venv /app/.venv
COPY alembic.ini .
COPY migrations/ migrations/
COPY trip_jinx/ trip_jinx/
COPY --from=dependencies /app/web/dist/ web/dist/
COPY --from=dependencies /app/data/geography/ data/geography/
COPY deploy/container-entrypoint.sh deploy/container-entrypoint.sh
USER 65532:65532
ENTRYPOINT ["/bin/sh", "/app/deploy/container-entrypoint.sh"]
CMD ["python", "-m", "uvicorn", "trip_jinx.main:app", "--host", "127.0.0.1", "--port", "8717", "--proxy-headers", "--forwarded-allow-ips=127.0.0.1"]
