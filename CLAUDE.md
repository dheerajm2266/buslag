# BusLag

Public dashboard for a few MBTA bus routes: live map, predicted arrivals, predicted-delay history.
Owner is a college junior who wants to learn: explain decisions briefly, one feature at a time.

## Commands
- Test: `.venv/bin/pytest`
- Run: `.venv/bin/uvicorn app.main:app --reload`

## Layout
- `app/config.py` settings from environment / `.env`
- `app/mbta.py` the only code that knows MBTA's API: fetching, caching, parsing
- `app/history.py` SQLite storage and the delay summary
- `app/collector.py` background loop that fills it, inside the web server process
- `app/schemas.py` our response shapes
- `app/main.py` endpoints
- `app/backup.py` safe database copy: `.venv/bin/python -m app.backup`
- `Dockerfile`, `fly.toml` hosting on Fly.io, steps in `docs/DEPLOY.md`; `.github/workflows/test.yml` automatic tests
- `static/` the website: plain HTML, CSS and JS, no build step; Leaflet and Chart.js from a CDN
- `tests/` use a fake MBTA; tests must never call the real API

## Rules
- Stack: FastAPI, SQLite, plain HTML/CSS/JS, Leaflet, Chart.js, Pytest. No ML, auth, Kafka or AWS in V1.
- Never call predictions "actual arrivals", or predicted delay "on-time performance".
- Credit MassDOT/MBTA; never use their logos or imply endorsement. See `docs/PREFLIGHT.md`.
- Run only one server process per database; two would collect twice.
- In the browser, show outside data with `textContent`, never as HTML.
- Secrets only in `.env` or host settings. Never ask for them in chat.
- Ask before publishing, pushing publicly, or spending money.
- Run tests and update `PROGRESS.md` after each milestone.
