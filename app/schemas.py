"""The JSON shapes our API returns. FastAPI also uses these to build /docs."""

from datetime import datetime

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
    headsign: str | None
    direction_id: int | None
    predicted_time: datetime
    scheduled_time: datetime | None


class PredictionsResponse(BaseModel):
    route_id: str
    fetched_at: datetime
    notice: str = "Times are MBTA predictions, not confirmed arrivals."
    predictions: list[Prediction]
