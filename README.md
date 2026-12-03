# Trip Jinx

Личный журнал путешествий с плоской картой и глобусом. Его можно открыть на компьютере и установить как веб-приложение на телефон.

Атлас объединяет отметки стран, регионов, городов и аэропортов, историю визитов и доступ к одному журналу с обоих устройств.

Во вкладке «Въезд» можно посмотреть правила туристической поездки для обычного загранпаспорта РФ. У проверенных направлений есть дата и государственные источники. Для других паспортов и направлений доступна проверка маршрута в [IATA Travel Centre](https://www.iatatravelcentre.com/).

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

## Аккаунты

У каждого аккаунта свой журнал посещений. Каталог мест и справочник въезда общие.

Первую учётную запись задают `OWNER_USERNAME` и `OWNER_PASSWORD_HASH`. Миграция привязывает существующие записи и сессии к этому логину. После миграции дополнительные аккаунты создаются командой `uv run --env-file .env python -m trip_jinx.accounts <логин>`. Команда запросит пароль в терминале.

## Каталог

География компилируется из открытых источников. Natural Earth и OurAirports находятся в общественном достоянии, GeoNames распространяется по CC BY 4.0. Скрипт упрощает границы и связывает точки с регионами. [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), [GeoNames](https://www.geonames.org/export/), [OurAirports](https://ourairports.com/data/)

Правила въезда хранятся в `trip_jinx/entry_rules.json`. После сверки всех записей с источниками обнови `checked_on`. Запись действует в пределах `valid_from` и `valid_through`, если эти границы заданы. Через 90 дней после сверки справочник возвращает направления в статус «Требует проверки».

## Перелёты

Из карточки города или страны можно выбрать аэропорт вылета, даты и число пассажиров. Поиск по городу предлагает аэропорты в радиусе 180 км. Поиск по стране по умолчанию охватывает до пяти аэропортов, а в списке можно выбрать конкретный аэропорт.

`TRAVELPAYOUTS_API_TOKEN` включает цены Aviasales в рублях, найденные в поисках за последние 48 часов. Токен задаётся в окружении FastAPI. В карточке показана цена одного билета, а ссылка Aviasales открывает поиск на те же даты с выбранным числом пассажиров. [Документация Aviasales Data API](https://support.travelpayouts.com/hc/en-us/articles/203956163-Aviasales-Data-API)

Для Trip Supporter задай `SELECTEL_API_KEY` в окружении FastAPI. `SELECTEL_MODEL` по умолчанию равен `deepseek/deepseek-v4.1-flash-1017`. Потоковые ответы и вызовы инструментов проходят через Selectel AI Router. Рассуждения отключены, веб-поиск запускается отдельным вызовом по необходимости. Если задан только `OPENAI_API_KEY`, чат использует OpenAI Responses API с `OPENAI_MODEL`. История сохраняется в базе отдельно для каждого аккаунта. [Документация Selectel AI Router](https://docs.selectel.ru/ai-router/)

Chromium для чтения публичных страниц запускается через отдельный Unix-сокет. На VPS запусти `sudo bash deploy/bootstrap-browser.sh`, затем задай `BROWSER_SOCKET=/run/trip-jinx-browser.sock` в окружении FastAPI. Chromium работает по запросу в отдельной службе с ограничениями сети и без доступа к окружению приложения.

Фото в маршруте загружаются из Wikimedia Commons по мере прокрутки. Карточка показывает автора, лицензию и ссылку на оригинальный файл.

## Выпуск

GitHub Actions проверяет Python, миграции PostgreSQL и сборку PWA на каждой ветке. Push в `main` после слияния запускает подготовку каталога и автоматическую выкладку. Принимающий скрипт проверяет здоровье новой версии и возвращает предыдущую при ошибке запуска.

На VPS используется отдельный пользователь `trip_jinx`, локальная база PostgreSQL и служба `trip-jinx.service`. Nginx проксирует выделенный HTTPS-поддомен на `127.0.0.1:8716`. Шаблоны и сценарий установки находятся в `deploy/`. Сценарий принимает домен аргументом и публичный ключ деплоя через stdin. Для выпуска GitHub Actions требуется переменная `PUBLIC_ORIGIN` и секреты `VPS_HOST`, `VPS_KNOWN_HOSTS` и `VPS_DEPLOY_KEY`.

Таймер `trip-jinx-backup.timer` сохраняет копии PostgreSQL в `/var/lib/trip-jinx/backups`. Копию можно проверить через `pg_restore --list` и восстановить в отдельную базу через `pg_restore --dbname DB_NAME FILE`.
