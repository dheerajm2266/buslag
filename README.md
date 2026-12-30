# BusLag

**Live site: https://buslag.fly.dev** · [API docs](https://buslag.fly.dev/docs)

[![Tests](https://github.com/dheerajm2266/buslag/actions/workflows/test.yml/badge.svg)](https://github.com/dheerajm2266/buslag/actions/workflows/test.yml)

See where Boston's route 1, 28 and 66 buses are, when they are predicted to arrive, and how
late they tend to be predicted at each hour of the day. Built on the official MBTA V3 API.

![BusLag showing route 1: live map, next bus and predicted delay by hour](docs/images/desktop.png)

<details>
<summary>Narrow-screen layout</summary>

<img src="docs/images/phone.png" alt="BusLag at phone size: the map on top, with the next bus below it" width="320">

</details>

## Features
- Your next bus first, in large text, compared with the schedule
- Remembers your stop on your device, finds the nearest one, and can be bookmarked or shared as a link
- Live map of buses, with the direction each one is facing
- Predicted-delay history by hour and by day, recorded every minute around the clock
- Clear messages when data is loading, missing, outdated or unavailable

**Built with** Python, FastAPI, SQLite, plain HTML/CSS/JavaScript, Leaflet, Chart.js, Pytest,
GitHub Actions, Docker and Fly.io.

## How it works

```mermaid
flowchart TB
    MBTA["MBTA V3 API"]
    subgraph Fly["One Fly.io machine"]
        Client["MBTA client<br/>15-second cache"]
        API["FastAPI<br/>endpoints"]
        Collector["Collector<br/>every 60 seconds"]
        DB[("SQLite on a<br/>persistent disk")]
    end
    Browser["Browser<br/>Leaflet + Chart.js"]

    MBTA --> Client
    Client -->|live data| API
    Client -->|predictions| Collector
    Collector -->|save| DB
    DB -->|delay history| API
    API -->|website and JSON| Browser
```

Arrows show which way data flows.

| Choice | Why | Trade-off |
|---|---|---|
| Browser talks to our API, not MBTA | Keeps the key private and lets visitors share one cache | One more thing to run |
| SQLite | One small app needs no separate database server | Limits us to one machine |
| Collector inside the web server | One process to deploy, and it shares the cache | Recording stops when the server does |
| One row per trip and stop, updated in place | No duplicates, and the table stays small | How a prediction changed over time is not kept |
| No frontend framework | One page does not need a build step | More manual page updates |

## Run it locally

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000. An MBTA key is optional: copy `.env.example` to `.env` and add one to
raise the limit from 20 to 1,000 requests per minute.

While the server runs, it records predictions every minute in `data/buslag.db`. Set
`COLLECTOR_ENABLED=false` to turn that off.

## Tests

```bash
.venv/bin/pytest
```

The tests use a fake MBTA, so they need no key or internet. On every pull request, GitHub runs them
and also builds the container, starts it and takes a backup.

## Endpoints

| Endpoint | Returns |
|---|---|
| `GET /health` | Whether this server is up |
| `GET /routes` | The tracked routes |
| `GET /routes/{id}/stops` | Stops in travel order; needs `direction_id` |
| `GET /routes/{id}/vehicles` | Current bus positions |
| `GET /routes/{id}/predictions` | Upcoming predicted times; filter with `stop_id`, `direction_id`, `limit` |
| `GET /routes/{id}/delays/daily` | Predicted-delay summary per day; `days` up to 90 |
| `GET /routes/{id}/delays/hourly` | The same, by hour of day in Boston |

## How delay is calculated

Predicted delay = predicted time - scheduled time, using MBTA's last prediction before the bus was
due. A row counts only if it was last updated within 5 minutes of the predicted time, so gaps in
collection do not turn early guesses into history. "Late" means 5 minutes or more. The final stop of
each trip is not recorded, because MBTA gives it no departure time.

## Limits
- Delays compare MBTA's *predictions* with the schedule. They do not measure when buses really arrived.
- Recording began on December 27, 2026, so early charts rest on little data.
- Three routes, one machine and no login, by design.

## More
[Hosting and backups](docs/DEPLOY.md) · [Data license, naming and cost research](docs/PREFLIGHT.md) ·
[Progress](PROGRESS.md)

## Data

Data provided by MassDOT/MBTA. This project is not affiliated with or endorsed by either.
Times are predictions, not confirmed arrivals. Map data © OpenStreetMap contributors.

"Nearest stop" works out distances in your browser. Your location is not sent to BusLag's server.
