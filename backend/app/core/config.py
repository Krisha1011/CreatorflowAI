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

    # --- generation LLM (ADR 0004): Gemini, other providers can be added behind the same interface ---
    llm_provider: Literal["gemini", "fake"] = "gemini"
    gemini_model: str = "gemini-3.8-flash"
    llm_timeout_s: int = 45
    # USD per 1M tokens, for cost estimates in llm_calls. Gemini 3.8 Flash: $0.75 / $3.75
    # until 31 Dec 2026, then $1.50 / $7.50 from 1 Jan 2027 (set LLM_PRICE_IN_PER_M /
    # LLM_PRICE_OUT_PER_M then, or change these). Check current Gemini pricing.
    llm_price_in_per_m: float = 0.75
    llm_price_out_per_m: float = 3.75
    # Shown in Settings → Usage as the month's LLM spend target (USD).
    monthly_llm_budget_usd: float = 5.0

    # --- images: Nano Banana 2.1, $0.0336 per 1K image + $1.50 per 1M input tokens ---
    image_provider: Literal["gemini", "fake"] = "gemini"
    gemini_image_model: str = "gemini-nano-banana-2.1"
    image_timeout_s: int = 90
    image_price_usd: float = 0.0336
    # Images a workspace may generate per month unless its owner sets another limit.
    default_monthly_image_limit: int = 50
    image_max_bytes: int = 10 * 1024 * 1024

    # --- reels (Reel editor) ---
    # Reels a workspace may make per month unless its owner sets another limit.
    default_monthly_reel_limit: int = 20
    reel_max_upload_bytes: int = 500 * 1024 * 1024  # all of a reel's clips together
    reel_max_seconds: float = 180.0  # footage uploaded for one reel, all clips together
    reel_max_clips: int = 10
    # ffmpeg threads for the final render: low, so the laptop's memory isn't exhausted.
    reel_render_threads: int = 2
    # Raw uploads are deleted this many days after the reel is published (the MP4 stays).
    reel_keep_raw_days: int = 7

    # --- AI reels (a reel made from a description: script, scenes, AI voice) ---
    # Off by default: nothing is spent until the owner turns it on (AI_REEL_ENABLED=true).
    ai_reel_enabled: bool = False
    # AI reels a workspace may start per month.
    ai_reel_monthly_limit: int = 10
    # AI reels also stop once the month's AI spend (llm_calls) reaches
    # monthly_llm_budget_usd, so a busy month can't run up a bill.
    ai_reel_respect_budget: bool = True
    # Text-to-speech: a Gemini TTS model (check the current model name and price).
    tts_provider: Literal["gemini", "fake"] = "gemini"
    gemini_tts_model: str = "gemini-2.5-flash-preview-tts"
    tts_timeout_s: int = 60
    # USD per 1M tokens: text in, audio out (25 audio tokens per second of speech).
    tts_price_in_per_m: float = 0.50
    tts_price_out_per_m: float = 10.0
    # Free stock videos for scenes (https://www.pexels.com/api/). Empty = no stock clips:
    # scenes use the brand's product photos, AI pictures or a plain card instead.
    pexels_api_key: str = ""
    # AI pictures one AI reel may make (each costs image_price_usd).
    ai_reel_max_images: int = 6
    # Product photos the person can upload with an AI reel (each up to image_max_bytes).
    ai_reel_max_photos: int = 6

    # --- agent workflow (Phase 5) ---
    # LangGraph checkpoints: postgres = runs survive restarts and resume on approval.
    checkpointer: Literal["postgres", "memory"] = "postgres"

    # --- publishing ---
    # handoff = nothing is posted automatically: when a post's time comes the team is
    # reminded to share it from a phone (Post to Instagram) and marks it posted.
    # simulated = the post is marked published at its time (tests and demos).
    publish_mode: Literal["handoff", "simulated"] = "simulated"

    # --- Instagram (Meta "Instagram API with Unified login") ---
    # From the Meta app: App settings > Basic (App ID / secret) and the login
    # configuration's ID. All three empty = the Connect Instagram button is hidden.
    meta_app_id: str = ""
    meta_app_secret: str = ""
    meta_login_config_id: str = ""
    meta_graph_url: str = "https://graph.facebook.com/v27.0"
    # Public https address of this app (the ngrok domain). Meta sends people back to it
    # after login and downloads post images from it, so it must be reachable online.
    public_base_url: str = ""

    # Morning "posting today" reminder, in each workspace's own time zone (hour, 0-23).
    morning_reminder_hour: int = 8

    # --- phone notifications (Web Push) ---
    # Make a key pair with: python -m app.scripts.vapid_keys >> ../.env
    # Without keys the bell still works; only lock-screen notifications are off.
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    # Who runs this server, for the push services: mailto:you@example.com or an https URL.
    # Empty = APP_BASE_URL when it's https.
    vapid_subject: str = ""

    # --- email (team invitations) ---
    # auto = real SMTP (e.g. Gmail) when SMTP_PASSWORD is set, else the local Mailpit
    # catcher (nothing leaves the machine). memory = tests.
    email_provider: Literal["auto", "smtp", "mailpit", "memory"] = "auto"
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_starttls: bool = True
    mailpit_host: str = "localhost"
    mailpit_port: int = 1025
    email_from: str = "CreatorFlow AI <no-reply@creatorflow.local>"
    email_timeout_s: int = 15
    # Where invite links point (the frontend).
    app_base_url: str = "http://localhost:5173"
    invite_ttl_days: int = 7


@lru_cache
def get_settings() -> Settings:
    return Settings()
