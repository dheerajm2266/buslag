# MetroPulse (working title)

Live bus locations and predicted arrivals for a few Boston bus routes, built on the
official MBTA V3 API. Delay history and the website come next; see [PROGRESS.md](PROGRESS.md).

## Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000/docs. An MBTA key is optional locally: copy `.env.example`
to `.env` and add one to raise the limit from 20 to 1,000 requests per minute.

Run the tests with `.venv/bin/pytest`.

## Endpoints

| Endpoint | Returns |
|---|---|
| `GET /health` | Whether this server is up |
| `GET /routes` | The tracked routes |
| `GET /routes/{id}/vehicles` | Current bus positions |
| `GET /routes/{id}/predictions` | Upcoming predicted times; filter with `stop_id`, `direction_id`, `limit` |

## Data

Data provided by MassDOT/MBTA. This project is not affiliated with or endorsed by either.
Times are predictions, not confirmed arrivals.
