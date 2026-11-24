from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from redis.asyncio import Redis
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.db import get_session

router = APIRouter(tags=["health"])


class Health(BaseModel):
    status: Literal["ok"]
    app: str
    version: str
    env: str


class Readiness(BaseModel):
    status: Literal["ok", "degraded"]
    database: bool
    redis: bool


@router.get("/health", response_model=Health)
async def health(settings: Settings = Depends(get_settings)) -> Health:
    """Liveness: the process is up. No dependencies checked."""
    return Health(
        status="ok", app=settings.app_name, version=settings.version, env=settings.app_env
    )


@router.get("/health/ready", response_model=Readiness)
async def ready(
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> Readiness:
    """Readiness: can we reach Postgres and Redis?"""
    db_ok = redis_ok = False
    try:
        await session.execute(text("SELECT 1"))
        db_ok = True
    except Exception:  # noqa: S110 - report as not ready
        pass
    try:
        client: Redis = Redis.from_url(settings.redis_url)
        async with client:
            redis_ok = bool(await client.ping())
    except Exception:  # noqa: S110
        pass
    return Readiness(
        status="ok" if db_ok and redis_ok else "degraded", database=db_ok, redis=redis_ok
    )
