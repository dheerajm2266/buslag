"""Background loop that records predictions while the server is running."""

import asyncio
import logging

from app.config import Settings
from app.history import History
from app.mbta import MBTAClient, MBTAError, parse_predictions

log = logging.getLogger("uvicorn.error")


async def collect_once(mbta: MBTAClient, history: History, settings: Settings) -> None:
    for route_id in settings.route_ids:
        # Each route is on its own: one failing must not stop the others or the loop.
        try:
            fetched_at, body = await mbta.predictions(route_id)
            predictions = parse_predictions(body, now=fetched_at)
            # SQLite blocks while it writes, so do it off the main thread.
            saved = await asyncio.to_thread(history.save, route_id, predictions, fetched_at)
            log.info("Collected route %s: %d predictions", route_id, saved)
        except MBTAError as exc:
            log.warning("Skipped route %s, MBTA unavailable: %s", route_id, exc)
        except Exception:
            log.exception("Could not collect route %s", route_id)


async def collect_forever(mbta: MBTAClient, history: History, settings: Settings) -> None:
    while True:
        await collect_once(mbta, history, settings)
        await asyncio.sleep(settings.collect_every_seconds)
