"""Saves predictions to SQLite and summarises them.

Times are stored as Unix seconds, so a delay is just one number minus another.
"""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from app.schemas import DailyDelay, HourlyDelay, Prediction

BOSTON = ZoneInfo("America/New_York")
LATE_SECONDS = 5 * 60
# A prediction made long before the bus was due says little about how it ended up.
# Only count a row if we were still updating it within this long of the bus.
MAX_LEAD_SECONDS = 5 * 60

SCHEMA = """
CREATE TABLE IF NOT EXISTS predictions (
    route_id       TEXT    NOT NULL,
    service_date   TEXT    NOT NULL,
    trip_id        TEXT    NOT NULL,
    stop_id        TEXT    NOT NULL,
    stop_sequence  INTEGER NOT NULL,
    stop_name      TEXT,
    direction_id   INTEGER,
    scheduled_time INTEGER NOT NULL,
    predicted_time INTEGER NOT NULL,
    collected_at   INTEGER NOT NULL,
    PRIMARY KEY (route_id, service_date, trip_id, stop_id, stop_sequence)
) WITHOUT ROWID
"""

# Seeing the same bus at the same stop again updates its row instead of adding one.
UPSERT = """
INSERT INTO predictions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT DO UPDATE SET
    stop_name      = excluded.stop_name,
    direction_id   = excluded.direction_id,
    scheduled_time = excluded.scheduled_time,
    predicted_time = excluded.predicted_time,
    collected_at   = excluded.collected_at
WHERE excluded.collected_at >= predictions.collected_at
"""

TOTALS = """
SELECT {bucket}                                     AS bucket,
       COUNT(*)                                     AS predictions,
       SUM(predicted_time - scheduled_time)         AS delay_seconds,
       SUM(predicted_time - scheduled_time >= :late) AS late
FROM predictions
WHERE route_id = :route_id
  AND service_date >= :since
  AND predicted_time <= :now
  AND predicted_time - collected_at <= :max_lead
GROUP BY bucket
ORDER BY bucket
"""


def service_date(moment: datetime) -> date:
    """The transit day runs from 3 AM to 3 AM, so a 12:30 AM bus is on last night's day."""
    return (moment.astimezone(BOSTON).replace(tzinfo=None) - timedelta(hours=3)).date()


class History:
    def __init__(self, path: Path):
        self._path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as db:
            # WAL lets the website read while the collector is writing.
            db.execute("PRAGMA journal_mode = WAL")
            db.execute(SCHEMA)

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        db = sqlite3.connect(self._path)
        db.row_factory = sqlite3.Row
        try:
            with db:  # commit if all went well, undo everything if not
                yield db
        finally:
            db.close()

    def save(self, route_id: str, predictions: list[Prediction], collected_at: datetime) -> int:
        """Store every prediction that has a matching scheduled time."""
        rows = [
            (
                route_id,
                service_date(p.scheduled_time).isoformat(),
                p.trip_id,
                p.stop_id,
                p.stop_sequence,
                p.stop_name,
                p.direction_id,
                int(p.scheduled_time.timestamp()),
                int(p.predicted_time.timestamp()),
                int(collected_at.timestamp()),
            )
            for p in predictions
            if p.scheduled_time and p.trip_id and p.stop_id and p.stop_sequence is not None
        ]
        with self._connect() as db:
            db.executemany(UPSERT, rows)
        return len(rows)

    def last_collected(self, route_id: str) -> datetime | None:
        with self._connect() as db:
            newest = db.execute(
                "SELECT MAX(collected_at) FROM predictions WHERE route_id = ?", (route_id,)
            ).fetchone()[0]
        return datetime.fromtimestamp(newest, BOSTON) if newest else None

    def _totals(self, bucket: str, route_id: str, days: int, now: datetime) -> list[sqlite3.Row]:
        """Add up delays per bucket. `bucket` is our own SQL, never user input."""
        since = service_date(now) - timedelta(days=days - 1)
        with self._connect() as db:
            return db.execute(
                TOTALS.format(bucket=bucket),
                {
                    "route_id": route_id,
                    "since": since.isoformat(),
                    "now": int(now.timestamp()),
                    "late": LATE_SECONDS,
                    "max_lead": MAX_LEAD_SECONDS,
                },
            ).fetchall()

    def daily(self, route_id: str, days: int, now: datetime) -> list[DailyDelay]:
        return [
            DailyDelay(
                service_date=row["bucket"],
                **_summary(row["predictions"], row["delay_seconds"], row["late"]),
            )
            for row in self._totals("service_date", route_id, days, now)
        ]

    def hourly(self, route_id: str, days: int, now: datetime) -> list[HourlyDelay]:
        """Group by the Boston hour each bus was scheduled, from 3 AM round to 2 AM."""
        by_hour: dict[int, list[int]] = {}
        for row in self._totals("scheduled_time / 3600", route_id, days, now):
            hour = datetime.fromtimestamp(row["bucket"] * 3600, BOSTON).hour
            totals = by_hour.setdefault(hour, [0, 0, 0])
            for i, column in enumerate(("predictions", "delay_seconds", "late")):
                totals[i] += row[column]
        return [
            HourlyDelay(hour=hour, **_summary(*by_hour[hour]))
            for hour in sorted(by_hour, key=lambda h: (h - 3) % 24)
        ]


def _summary(predictions: int, delay_seconds: int, late: int) -> dict:
    return {
        "predictions": predictions,
        "average_predicted_delay_minutes": round(delay_seconds / predictions / 60, 1),
        "predicted_late_percent": round(100 * late / predictions, 1),
    }
