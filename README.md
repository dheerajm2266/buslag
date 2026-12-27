# BusLag

A website showing live bus locations, predicted arrivals and predicted-delay history for a few
Boston bus routes, built on the official MBTA V3 API. Progress: [PROGRESS.md](PROGRESS.md).

## Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000 for the website, or http://127.0.0.1:8000/docs for the API. An MBTA key is optional locally: copy `.env.example`
to `.env` and add one to raise the limit from 20 to 1,000 requests per minute.

While the server runs, it records predictions every minute in `data/buslag.db`. It stops
recording when the server stops or the computer sleeps. Set `COLLECTOR_ENABLED=false` to turn it off.

Run the tests with `.venv/bin/pytest`. GitHub also runs them on every pull request.

Backups and hosting: [docs/DEPLOY.md](docs/DEPLOY.md).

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

## Data

Data provided by MassDOT/MBTA. This project is not affiliated with or endorsed by either.
Times are predictions, not confirmed arrivals.
