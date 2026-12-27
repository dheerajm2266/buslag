import asyncio
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from app.collector import collect_forever
from app.config import Settings
from app.history import LATE_SECONDS, History
from app.mbta import MBTAClient, MBTAError, parse_predictions, parse_routes, parse_vehicles
from app.schemas import (
    DailyDelaysResponse,
    PredictionsResponse,
    RoutesResponse,
    VehiclesResponse,
)


def create_app(
    settings: Settings | None = None, transport: httpx.AsyncBaseTransport | None = None
) -> FastAPI:
    """Build the app. Tests pass a fake transport so they never call the real MBTA."""
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.mbta = MBTAClient(settings, transport)
        app.state.history = History(settings.database_path)
        collector = None
        if settings.collector_enabled:
            collector = asyncio.create_task(
                collect_forever(app.state.mbta, app.state.history, settings)
            )
        yield
        if collector:
            collector.cancel()
            with suppress(asyncio.CancelledError):
                await collector
        await app.state.mbta.close()

    app = FastAPI(
        title="MetroPulse",
        description="Live and predicted MBTA bus data. Data provided by MassDOT/MBTA. "
        "Not affiliated with or endorsed by MassDOT or the MBTA.",
        version="0.1.0",
        lifespan=lifespan,
    )

    @app.exception_handler(MBTAError)
    async def mbta_unavailable(request: Request, exc: MBTAError):
        return JSONResponse(
            status_code=503,
            content={"detail": "MBTA data is temporarily unavailable. Please try again shortly."},
            headers={"Retry-After": "30"},
        )

    def client(request: Request) -> MBTAClient:
        return request.app.state.mbta

    def known_route(route_id: str) -> str:
        if route_id not in settings.route_ids:
            raise HTTPException(404, "This route is not tracked.")
        return route_id

    Client = Annotated[MBTAClient, Depends(client)]
    RouteId = Annotated[str, Depends(known_route)]

    @app.get("/health")
    async def health() -> dict[str, str]:
        """Is our server up? Deliberately does not depend on MBTA."""
        return {"status": "ok"}

    @app.get("/routes")
    async def routes(mbta: Client) -> RoutesResponse:
        fetched_at, body = await mbta.get(
            "/routes", {"filter[id]": ",".join(settings.route_ids)}, settings.route_cache_seconds
        )
        return RoutesResponse(fetched_at=fetched_at, routes=parse_routes(body))

    @app.get("/routes/{route_id}/vehicles")
    async def vehicles(route_id: RouteId, mbta: Client) -> VehiclesResponse:
        fetched_at, body = await mbta.get(
            "/vehicles", {"filter[route]": route_id}, settings.live_cache_seconds
        )
        return VehiclesResponse(
            route_id=route_id, fetched_at=fetched_at, vehicles=parse_vehicles(body)
        )

    @app.get("/routes/{route_id}/predictions")
    async def predictions(
        route_id: RouteId,
        mbta: Client,
        stop_id: str | None = None,
        direction_id: Annotated[int | None, Query(ge=0, le=1)] = None,
        limit: Annotated[int, Query(ge=1, le=200)] = 20,
    ) -> PredictionsResponse:
        fetched_at, body = await mbta.predictions(route_id)
        found = [
            p
            for p in parse_predictions(body, now=datetime.now(timezone.utc))
            if (stop_id is None or p.stop_id == stop_id)
            and (direction_id is None or p.direction_id == direction_id)
        ]
        return PredictionsResponse(
            route_id=route_id, fetched_at=fetched_at, predictions=found[:limit]
        )

    # Plain "def": FastAPI runs it in a worker thread, so SQLite cannot block the server.
    @app.get("/routes/{route_id}/delays/daily")
    def daily_delays(
        route_id: RouteId,
        request: Request,
        days: Annotated[int, Query(ge=1, le=90)] = 14,
    ) -> DailyDelaysResponse:
        history: History = request.app.state.history
        return DailyDelaysResponse(
            route_id=route_id,
            last_collected_at=history.last_collected(route_id),
            late_means_minutes=LATE_SECONDS // 60,
            days=history.daily(route_id, days, now=datetime.now(timezone.utc)),
        )

    return app


app = create_app()
