"""The JSON shapes our API returns. FastAPI also uses these to build /docs."""

from datetime import date, datetime

from pydantic import BaseModel


class Route(BaseModel):
    id: str
    name: str
    direction_names: list[str]


class RoutesResponse(BaseModel):
    fetched_at: datetime
    routes: list[Route]


class Vehicle(BaseModel):
    id: str
    label: str | None
    latitude: float
    longitude: float
    bearing: float | None
    direction_id: int | None
    status: str | None
    updated_at: datetime | None


class VehiclesResponse(BaseModel):
    route_id: str
    fetched_at: datetime
    vehicles: list[Vehicle]


class Prediction(BaseModel):
    id: str
    trip_id: str | None
    stop_id: str | None
    stop_name: str | None
    stop_sequence: int | None
    headsign: str | None
    direction_id: int | None
    predicted_time: datetime
    scheduled_time: datetime | None


class PredictionsResponse(BaseModel):
    route_id: str
    fetched_at: datetime
    notice: str = "Times are MBTA predictions, not confirmed arrivals."
    predictions: list[Prediction]


class DailyDelay(BaseModel):
    service_date: date
    predictions: int
    average_predicted_delay_minutes: float
    predicted_late_percent: float


class DailyDelaysResponse(BaseModel):
    route_id: str
    last_collected_at: datetime | None
    late_means_minutes: int
    notice: str = (
        "Based on MBTA's last recorded prediction before each bus was due, "
        "not on confirmed arrival times."
    )
    days: list[DailyDelay]
