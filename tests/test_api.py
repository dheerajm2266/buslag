"""These tests replace MBTA with a fake, so they are fast and work offline."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.mbta import parse_predictions

NOW = datetime.now(timezone.utc)


def at(minutes: float) -> str:
    return (NOW + timedelta(minutes=minutes)).isoformat()


def prediction(id: str, arrival, departure, stop="s1", schedule=None, **attributes) -> dict:
    link = {"stop": stop, "trip": "t1", "schedule": schedule}
    return {
        "id": id,
        "attributes": {
            "arrival_time": arrival,
            "departure_time": departure,
            "direction_id": 0,
            "schedule_relationship": None,
            **attributes,
        },
        "relationships": {
            k: {"data": {"type": k, "id": v} if v else None} for k, v in link.items()
        },
    }


ROUTES = {
    "data": [
        {
            "id": "1",
            "attributes": {
                "long_name": "Harvard Square - Nubian Station",
                "direction_names": ["Outbound", "Inbound"],
                "direction_destinations": ["Harvard Square", "Nubian Station"],
            },
        }
    ]
}
VEHICLES = {
    "data": [
        {
            "id": "y1",
            "attributes": {
                "label": "1918",
                "latitude": 42.3,
                "longitude": -71.1,
                "bearing": 90,
                "direction_id": 0,
                "current_status": "STOPPED_AT",
                "updated_at": at(-1),
            },
        },
        {"id": "no-gps", "attributes": {"latitude": None, "longitude": None}},
    ]
}
PREDICTIONS = {
    "data": [
        prediction("later", at(20), at(20), stop="s2", direction_id=1),
        prediction("soon", at(5), at(6), schedule="sch1"),
        prediction("departed", at(-2), at(-1)),
        prediction("last-stop", at(3), None),
        prediction("cancelled", at(4), at(4), schedule_relationship="CANCELLED"),
        prediction("first-stop", None, at(10), schedule="sch1"),
    ],
    "included": [
        {
            "type": "stop",
            "id": "s1",
            "attributes": {"name": "Harvard"},
            "relationships": {"parent_station": {"data": {"id": "place-harsq"}}},
        },
        {"type": "trip", "id": "t1", "attributes": {"headsign": "Nubian"}},
        {
            "type": "schedule",
            "id": "sch1",
            "attributes": {"arrival_time": at(1), "departure_time": at(2)},
        },
    ],
}


STOPS = {
    "data": [
        {"id": id, "attributes": {"name": id, "latitude": 42.3, "longitude": -71.1}}
        for id in ("place-harsq", "s2")
    ]
}


class FakeMBTA:
    def __init__(self):
        self.requests: list[httpx.Request] = []
        self.failure: httpx.Response | Exception | None = None

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if isinstance(self.failure, Exception):
            raise self.failure
        if self.failure:
            return self.failure
        bodies = {
            "/routes": ROUTES,
            "/stops": STOPS,
            "/vehicles": VEHICLES,
            "/predictions": PREDICTIONS,
        }
        return httpx.Response(200, json=bodies[request.url.path])


@pytest.fixture
def mbta():
    return FakeMBTA()


@pytest.fixture
def api(mbta, tmp_path):
    settings = Settings(
        _env_file=None,
        mbta_api_key="test-key",
        route_ids=["1", "28"],
        database_path=tmp_path / "test.db",
        collector_enabled=False,
    )
    with TestClient(create_app(settings, httpx.MockTransport(mbta))) as client:
        yield client


def ids(response) -> list[str]:
    return [p["id"] for p in response.json()["predictions"]]


def test_health_works_even_when_mbta_is_down(api, mbta):
    mbta.failure = httpx.ConnectError("down")
    assert api.get("/health").json() == {"status": "ok"}


def test_routes(api, mbta):
    body = api.get("/routes").json()
    assert body["routes"][0]["name"] == "Harvard Square - Nubian Station"
    assert mbta.requests[0].url.params["filter[id]"] == "1,28"
    assert mbta.requests[0].headers["x-api-key"] == "test-key"


def test_vehicles_without_a_position_are_dropped(api):
    body = api.get("/routes/1/vehicles").json()
    assert [v["id"] for v in body["vehicles"]] == ["y1"]
    assert body["fetched_at"]


def test_predictions_hide_unboardable_buses_and_sort_by_time(api):
    assert ids(api.get("/routes/1/predictions")) == ["soon", "first-stop", "later"]


def test_prediction_joins_stop_trip_and_schedule(api):
    body = api.get("/routes/1/predictions").json()
    soon, first_stop, later = body["predictions"]
    assert (soon["stop_name"], soon["headsign"]) == ("Harvard", "Nubian")
    # Arrival is compared with scheduled arrival, departure with scheduled departure.
    assert datetime.fromisoformat(soon["scheduled_time"]) == datetime.fromisoformat(at(1))
    assert datetime.fromisoformat(first_stop["scheduled_time"]) == datetime.fromisoformat(at(2))
    assert later["scheduled_time"] is None
    assert "not confirmed arrivals" in body["notice"]


@pytest.mark.parametrize(
    ("minutes_late", "matches"), [(-24 * 60, False), (90, True), (24 * 60 + 4, False)]
)
def test_a_schedule_from_another_day_is_ignored(minutes_late, matches):
    """Just before 3 AM, MBTA pairs the next morning's buses with the previous day's schedule."""
    schedule = {"arrival_time": at(10 - minutes_late), "departure_time": at(10 - minutes_late)}
    body = {
        "data": [prediction("p", at(10), at(10), schedule="sch")],
        "included": [{"type": "schedule", "id": "sch", "attributes": schedule}],
    }
    (found,) = parse_predictions(body, now=NOW)
    assert (found.scheduled_time is not None) == matches


def test_prediction_filters(api):
    assert ids(api.get("/routes/1/predictions?stop_id=s2")) == ["later"]
    assert ids(api.get("/routes/1/predictions?direction_id=1")) == ["later"]
    assert ids(api.get("/routes/1/predictions?limit=1")) == ["soon"]
    assert api.get("/routes/1/predictions?limit=0").status_code == 422


def test_choosing_a_station_finds_buses_at_its_bays(api):
    assert ids(api.get("/routes/1/predictions?stop_id=place-harsq")) == ["soon", "first-stop"]


def test_stops_keep_route_order(api, mbta):
    body = api.get("/routes/1/stops?direction_id=0").json()
    assert [s["id"] for s in body["stops"]] == ["place-harsq", "s2"]
    assert mbta.requests[0].url.params["filter[direction_id]"] == "0"
    assert api.get("/routes/1/stops").status_code == 422


def test_website_is_served_without_hiding_the_api(api):
    assert "<title>BusLag" in api.get("/").text
    assert api.get("/app.js").status_code == 200
    assert api.get("/docs").status_code == 200
    assert api.get("/.env").status_code == 404


@pytest.mark.parametrize("path", ["/", "/app.js", "/style.css"])
def test_browsers_recheck_website_files(api, path):
    first = api.get(path)
    assert first.headers["cache-control"] == "no-cache"
    again = api.get(path, headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304
    assert again.headers["cache-control"] == "no-cache"


def test_untracked_route_is_404_and_never_reaches_mbta(api, mbta):
    assert api.get("/routes/999/vehicles").status_code == 404
    assert mbta.requests == []


def test_repeat_requests_use_the_cache(api, mbta):
    first = api.get("/routes/1/vehicles").json()
    assert api.get("/routes/1/vehicles").json() == first
    assert len(mbta.requests) == 1


@pytest.mark.parametrize(
    "failure",
    [
        httpx.ConnectError("down"),
        httpx.ReadTimeout("slow"),
        httpx.Response(429),
        httpx.Response(500),
        httpx.Response(200, text="<html>not json</html>"),
        httpx.Response(200, json={"errors": []}),
    ],
    ids=["unreachable", "timeout", "rate-limited", "server-error", "not-json", "wrong-shape"],
)
def test_mbta_failures_become_a_clean_503_then_recover(api, mbta, failure):
    mbta.failure = failure
    response = api.get("/routes/1/vehicles")
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "30"
    mbta.failure = None
    assert api.get("/routes/1/vehicles").status_code == 200
