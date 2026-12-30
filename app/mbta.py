"""Everything that knows about the MBTA V3 API lives here."""

import asyncio
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import httpx

from app.config import Settings
from app.schemas import Prediction, Route, Stop, Vehicle

NOT_RUNNING = {"CANCELLED", "CANCELED", "SKIPPED", "NO_DATA"}
# Just before 3 AM, MBTA can pair a bus with the previous day's schedule. A gap this
# large means the wrong day, not a late bus.
WRONG_DAY = timedelta(hours=12)


class MBTAError(Exception):
    """MBTA was unreachable, refused the request, or sent something unreadable."""


class MBTAClient:
    """Fetches from MBTA, remembering each answer briefly.

    The cache means 100 visitors cost the same number of MBTA requests as one.
    """

    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        key = settings.mbta_api_key.get_secret_value()
        self._live_ttl = settings.live_cache_seconds
        self._http = httpx.AsyncClient(
            base_url=settings.mbta_base_url,
            headers={"x-api-key": key} if key else {},
            timeout=10,
            transport=transport,
        )
        self._cache: dict[tuple, tuple[float, datetime, dict]] = {}
        self._locks: dict[tuple, asyncio.Lock] = defaultdict(asyncio.Lock)

    async def close(self) -> None:
        await self._http.aclose()

    async def get(self, path: str, params: dict[str, str], ttl: float) -> tuple[datetime, dict]:
        """Return (when we fetched it, the JSON body)."""
        cache_key = (path, *sorted(params.items()))
        # The lock stops simultaneous visitors from all fetching the same thing.
        async with self._locks[cache_key]:
            cached = self._cache.get(cache_key)
            if cached and time.monotonic() - cached[0] < ttl:
                return cached[1], cached[2]
            try:
                response = await self._http.get(path, params=params)
                response.raise_for_status()
                body = response.json()
            except (httpx.HTTPError, ValueError) as exc:
                raise MBTAError(type(exc).__name__) from exc
            if not isinstance(body, dict) or not isinstance(body.get("data"), list):
                raise MBTAError("unexpected response shape")
            fetched_at = datetime.now(timezone.utc)
            self._cache[cache_key] = (time.monotonic(), fetched_at, body)
            return fetched_at, body

    async def predictions(self, route_id: str) -> tuple[datetime, dict]:
        """Shared by the website and the collector, so they share the cache too."""
        params = {"filter[route]": route_id, "include": "stop,trip,schedule"}
        return await self.get("/predictions", params, self._live_ttl)


def _related_id(item: dict, name: str) -> str | None:
    data = item.get("relationships", {}).get(name, {}).get("data")
    return data["id"] if data else None


def _time(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def parse_routes(body: dict) -> list[Route]:
    return [
        Route(
            id=item["id"],
            name=item["attributes"]["long_name"],
            direction_names=item["attributes"].get("direction_names") or [],
            direction_destinations=item["attributes"].get("direction_destinations") or [],
        )
        for item in body["data"]
    ]


def parse_stops(body: dict) -> list[Stop]:
    """MBTA returns these in the order the bus reaches them."""
    return [
        Stop(id=item["id"], **{k: item["attributes"][k] for k in ("name", "latitude", "longitude")})
        for item in body["data"]
        if item["attributes"].get("latitude") is not None
    ]


def parse_vehicles(body: dict) -> list[Vehicle]:
    vehicles = []
    for item in body["data"]:
        a = item["attributes"]
        if a.get("latitude") is None or a.get("longitude") is None:
            continue  # cannot be drawn on a map
        vehicles.append(
            Vehicle(
                id=item["id"],
                label=a.get("label"),
                latitude=a["latitude"],
                longitude=a["longitude"],
                bearing=a.get("bearing"),
                direction_id=a.get("direction_id"),
                status=a.get("current_status"),
                updated_at=_time(a.get("updated_at")),
            )
        )
    return vehicles


def parse_predictions(body: dict, now: datetime) -> list[Prediction]:
    """Keep only buses a rider could still board, soonest first.

    Follows MBTA's display guidelines: hide a prediction whose departure time is
    missing or past, and show the arrival time, falling back to departure.
    """
    # MBTA sends stops, trips and schedules once each in "included"; predictions
    # refer to them by id. Index them so we can join the two.
    included = {(i["type"], i["id"]): i["attributes"] for i in body.get("included", [])}
    # Predictions name a bus bay ("64"), but stop lists name its station ("place-nubn").
    stations = {
        i["id"]: _related_id(i, "parent_station")
        for i in body.get("included", [])
        if i["type"] == "stop"
    }

    predictions = []
    for item in body["data"]:
        a = item["attributes"]
        departure = _time(a.get("departure_time"))
        if departure is None or departure <= now or a.get("schedule_relationship") in NOT_RUNNING:
            continue
        stop = included.get(("stop", _related_id(item, "stop")), {})
        trip = included.get(("trip", _related_id(item, "trip")), {})
        schedule = included.get(("schedule", _related_id(item, "schedule")), {})
        # Compare like with like: arrival with arrival, or departure with departure.
        field = "arrival_time" if a.get("arrival_time") else "departure_time"
        predicted, scheduled = _time(a[field]), _time(schedule.get(field))
        if scheduled and abs(predicted - scheduled) > WRONG_DAY:
            scheduled = None
        predictions.append(
            Prediction(
                id=item["id"],
                trip_id=_related_id(item, "trip"),
                stop_id=_related_id(item, "stop"),
                station_id=stations.get(_related_id(item, "stop")),
                stop_name=stop.get("name"),
                stop_sequence=a.get("stop_sequence"),
                headsign=trip.get("headsign"),
                direction_id=a.get("direction_id"),
                predicted_time=predicted,
                scheduled_time=scheduled,
            )
        )
    return sorted(predictions, key=lambda p: p.predicted_time)
