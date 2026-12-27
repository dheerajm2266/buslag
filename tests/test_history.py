import asyncio
import sqlite3
import time
from datetime import date, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from app.collector import collect_once
from app.config import Settings
from app.history import BOSTON, History, service_date
from app.main import create_app
from app.mbta import MBTAClient
from app.schemas import Prediction

NOON = datetime(2026, 12, 28, 12, 0, tzinfo=BOSTON)


def bus(trip="t1", delay=0, scheduled=NOON, **changes) -> Prediction:
    values = {
        "id": "p",
        "trip_id": trip,
        "stop_id": "s1",
        "station_id": None,
        "stop_name": "Harvard",
        "stop_sequence": 1,
        "headsign": "Nubian",
        "direction_id": 0,
        "scheduled_time": scheduled,
        "predicted_time": scheduled + timedelta(minutes=delay),
    }
    return Prediction(**values | changes)


def record(history, *buses, minutes_before=1):
    """Save each bus as if we last saw it shortly before it was predicted to come."""
    for b in buses:
        history.save("1", [b], b.predicted_time - timedelta(minutes=minutes_before))


@pytest.fixture
def path(tmp_path):
    return tmp_path / "new-folder" / "test.db"


@pytest.fixture
def history(path):
    return History(path)


def count(path) -> int:
    with sqlite3.connect(path) as db:
        return db.execute("SELECT COUNT(*) FROM predictions").fetchone()[0]


def test_daily_summary_matches_a_hand_calculation(history):
    # Delays of 7, 3, 0 and -2 minutes: average 2.0, and one of four is 5+ late.
    record(history, bus("a", 7), bus("b", 3), bus("c", 0), bus("d", -2))
    [day] = history.daily("1", days=1, now=NOON + timedelta(hours=1))
    assert day.service_date == date(2026, 12, 28)
    assert day.predictions == 4
    assert day.average_predicted_delay_minutes == 2.0
    assert day.predicted_late_percent == 25.0


def test_exactly_five_minutes_counts_as_late(history):
    record(history, bus("a", 5), bus("b", 4.9))
    [day] = history.daily("1", days=1, now=NOON + timedelta(hours=1))
    assert day.predicted_late_percent == 50.0


def test_seeing_a_bus_again_updates_it_instead_of_duplicating(history, path):
    history.save("1", [bus(delay=2)], NOON - timedelta(minutes=10))
    history.save("1", [bus(delay=6)], NOON + timedelta(minutes=2))
    history.save("1", [bus(delay=1)], NOON - timedelta(minutes=5))  # arrives out of order
    assert count(path) == 1
    [day] = history.daily("1", days=1, now=NOON + timedelta(hours=1))
    assert day.average_predicted_delay_minutes == 6.0


def test_a_trip_visiting_one_stop_twice_keeps_both(history, path):
    record(history, bus(stop_sequence=1), bus(stop_sequence=30))
    assert count(path) == 2


def test_predictions_without_a_schedule_are_not_stored(history, path):
    assert history.save("1", [bus(scheduled_time=None)], NOON) == 0
    assert count(path) == 0


def test_summary_ignores_buses_still_to_come_and_early_guesses(history):
    record(history, bus("done", 1), bus("upcoming", 90))
    record(history, bus("collector-stopped", 40), minutes_before=30)
    [day] = history.daily("1", days=1, now=NOON + timedelta(hours=1))
    assert (day.predictions, day.average_predicted_delay_minutes) == (1, 1.0)


def test_days_and_routes_are_kept_separate(history):
    record(history, bus(delay=2), bus(delay=4, scheduled=NOON - timedelta(days=1)))
    later = NOON + timedelta(hours=1)
    assert [d.average_predicted_delay_minutes for d in history.daily("1", 2, later)] == [4, 2]
    assert len(history.daily("1", 1, later)) == 1
    assert history.daily("28", 2, later) == []


def test_hourly_summary_combines_days_and_follows_the_service_day(history):
    midnight = NOON.replace(hour=0) + timedelta(days=1, minutes=30)
    record(
        history,
        bus("a", 2),
        bus("b", 6, scheduled=NOON - timedelta(days=1)),
        bus("night", 1, scheduled=midnight),
    )
    noon, night = history.hourly("1", days=7, now=midnight + timedelta(hours=1))
    assert (noon.hour, noon.predictions) == (12, 2)
    assert (noon.average_predicted_delay_minutes, noon.predicted_late_percent) == (4.0, 50.0)
    assert (night.hour, night.predictions) == (0, 1)


@pytest.mark.parametrize(
    ("clock", "expected"),
    [("2026-12-28T00:30", 27), ("2026-12-28T02:59", 27), ("2026-12-28T03:00", 28)],
)
def test_after_midnight_buses_belong_to_the_previous_service_day(clock, expected):
    assert service_date(datetime.fromisoformat(clock).replace(tzinfo=BOSTON)).day == expected


def test_data_survives_a_restart(history, path):
    record(history, bus())
    assert History(path).last_collected("1") == NOON - timedelta(minutes=1)


def mbta_response(request: httpx.Request) -> httpx.Response:
    soon = (datetime.now(BOSTON) + timedelta(minutes=5)).isoformat()
    times = {"arrival_time": soon, "departure_time": soon}
    links = {"stop": "s1", "trip": "t1", "schedule": "x"}
    return httpx.Response(
        200,
        json={
            "data": [
                {
                    "id": "p1",
                    "attributes": {**times, "stop_sequence": 1, "direction_id": 0},
                    "relationships": {k: {"data": {"id": v}} for k, v in links.items()},
                }
            ],
            "included": [{"type": "schedule", "id": "x", "attributes": times}],
        },
    )


@pytest.mark.parametrize(
    "bad", [httpx.Response(500), httpx.Response(200, json={"data": [{"id": "broken"}]})]
)
def test_one_failing_route_does_not_stop_the_others(history, bad):
    def fake(request):
        return bad if request.url.params["filter[route]"] == "1" else mbta_response(request)

    async def run():
        settings = Settings(_env_file=None, route_ids=["1", "28"])
        client = MBTAClient(settings, httpx.MockTransport(fake))
        await collect_once(client, history, settings)
        await client.close()

    asyncio.run(run())
    assert history.last_collected("1") is None
    assert history.last_collected("28") is not None


def test_server_collects_in_the_background_and_serves_the_summary(path):
    settings = Settings(_env_file=None, route_ids=["1"], database_path=path)
    with TestClient(create_app(settings, httpx.MockTransport(mbta_response))) as api:
        for _ in range(100):
            body = api.get("/routes/1/delays/daily").json()
            if body["last_collected_at"]:
                break
            time.sleep(0.02)
        assert body["last_collected_at"]
        assert body["days"] == []  # the only bus has not come yet
        assert "not on confirmed arrival times" in body["notice"]
        assert api.get("/routes/999/delays/daily").status_code == 404
        assert api.get("/routes/1/delays/daily?days=0").status_code == 422
