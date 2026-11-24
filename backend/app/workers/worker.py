"""ARQ worker. Run with: arq app.workers.worker.WorkerSettings"""

from typing import Any, ClassVar

from arq.connections import RedisSettings

from app.core.config import get_settings
from app.core.logging import configure_logging


async def ping_job(_ctx: dict[str, Any]) -> str:
    """Proves the API -> Redis -> worker round-trip (expanded in Phase 2)."""
    return "pong"


async def startup(_ctx: dict[str, Any]) -> None:
    configure_logging(get_settings().log_level)


class WorkerSettings:
    functions: ClassVar[list[Any]] = [ping_job]
    on_startup = startup
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
