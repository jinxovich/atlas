# Trip Jinx

Личный журнал путешествий с плоской картой и глобусом. Его можно открыть на компьютере и установить как веб-приложение на телефон.

Первый выпуск объединяет отметки стран, регионов, городов и аэропортов, историю визитов и доступ к одному журналу с обоих устройств.

## Локальный запуск

Требуются Python 3.12, uv, Node.js 24 и pnpm. Скопируй `.env.example` в `.env` и создай хеш своего пароля командой `uv run python -m trip_jinx.owner`. Запиши результат в `OWNER_PASSWORD_HASH`, заключив его в одинарные кавычки.

```sh
uv sync --group geography
pnpm --dir web install --frozen-lockfile
pnpm --dir web build
uv run python -m scripts.prepare_geography
uv run --env-file .env alembic upgrade head
uv run --env-file .env python -m trip_jinx.load_catalog data/geography/places.jsonl.gz
uv run uvicorn trip_jinx.main:app --env-file .env
```

Сайт открывается по адресу [127.0.0.1:8000](http://127.0.0.1:8000/). На телефоне его можно добавить на главный экран из браузера после выпуска по HTTPS.

## Каталог

География компилируется из открытых источников. Natural Earth и OurAirports находятся в общественном достоянии, GeoNames распространяется по CC BY 4.0. Скрипт упрощает границы и связывает точки с регионами. [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), [GeoNames](https://www.geonames.org/export/), [OurAirports](https://ourairports.com/data/)

## Выпуск

GitHub Actions проверяет Python, миграции PostgreSQL и сборку PWA на каждой ветке. Push в `main` после слияния запускает подготовку каталога и автоматическую выкладку. Принимающий скрипт проверяет здоровье новой версии и возвращает предыдущую при ошибке запуска.

На VPS используется отдельный пользователь `trip_jinx`, локальная база PostgreSQL и служба `trip-jinx.service`. Nginx проксирует выделенный HTTPS-поддомен на `127.0.0.1:8716`. Шаблоны и сценарий установки находятся в `deploy/`. Сценарий принимает домен аргументом и публичный ключ деплоя через stdin. Для выпуска GitHub Actions требуется переменная `PUBLIC_ORIGIN` и секреты `VPS_HOST`, `VPS_KNOWN_HOSTS` и `VPS_DEPLOY_KEY`.

Таймер `trip-jinx-backup.timer` сохраняет копии PostgreSQL в `/var/lib/trip-jinx/backups`. Копию можно проверить через `pg_restore --list` и восстановить в отдельную базу через `pg_restore --dbname DB_NAME FILE`.
