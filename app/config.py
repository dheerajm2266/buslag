from pathlib import Path

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Read from environment variables, or a local .env file."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    mbta_api_key: SecretStr = SecretStr("")
    mbta_base_url: str = "https://api-v3.mbta.com"
    route_ids: list[str] = ["1", "28", "66"]
    live_cache_seconds: float = 15
    route_cache_seconds: float = 3600
    database_path: Path = Path("data/metropulse.db")
    collector_enabled: bool = True
    collect_every_seconds: float = 60
