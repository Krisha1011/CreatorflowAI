from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All configuration comes from the environment (see .env.example)."""

    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    app_name: str = "CreatorFlow AI"
    app_env: str = "development"
    version: str = "0.2.0"
    log_level: str = "INFO"
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173"])

    database_url: str = "postgresql+asyncpg://creatorflow:creatorflow@localhost:55432/creatorflow"
    redis_url: str = "redis://localhost:6379/0"

    # --- auth ---
    jwt_secret: str = "change-me"  # noqa: S105 - dev default; must be overridden in prod
    jwt_algorithm: str = "HS256"
    access_token_ttl_min: int = 15
    refresh_token_ttl_days: int = 7

    # --- rate limiting (auth routes) ---
    rate_limit_backend: Literal["redis", "memory"] = "redis"
    auth_rate_limit_per_min: int = 10

    llm_provider: str = "anthropic"
    llm_model: str = "claude-sonnet-5-5"


@lru_cache
def get_settings() -> Settings:
    return Settings()
