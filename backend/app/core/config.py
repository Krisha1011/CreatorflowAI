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

    # --- object storage (S3 API: SeaweedFS locally) ---
    s3_endpoint_url: str = "http://localhost:9000"
    s3_access_key: str = "creatorflow"
    s3_secret_key: str = "creatorflow-dev-secret"  # noqa: S105 - dev default
    s3_bucket: str = "creatorflow"
    s3_region: str = "us-east-1"

    # --- embeddings (ADR 0004) ---
    # auto = gemini when GEMINI_API_KEY is set, else a deterministic offline fake.
    embedding_provider: Literal["auto", "gemini", "fake"] = "auto"
    embedding_model: str = "gemini-embedding-001"
    embedding_dim: int = 768
    gemini_api_key: str = ""

    # --- knowledge ingestion ---
    knowledge_max_bytes: int = 10 * 1024 * 1024

    # --- generation LLM (ADR 0004): Gemini now, Claude later behind the same interface ---
    llm_provider: Literal["gemini", "fake"] = "gemini"
    gemini_model: str = "gemini-2.5-flash"
    llm_timeout_s: int = 45
    # USD per 1M tokens, for cost estimates in llm_calls. Check current Gemini pricing.
    llm_price_in_per_m: float = 0.30
    llm_price_out_per_m: float = 2.50


@lru_cache
def get_settings() -> Settings:
    return Settings()
