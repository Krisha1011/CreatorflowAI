"""Fixed-window rate limiting for auth routes (Redis in prod, memory in tests)."""

import time
from collections import defaultdict
from typing import Protocol

from fastapi import Request
from redis.asyncio import Redis

from app.core.config import get_settings
from app.core.errors import AppError


def _now() -> float:
    """Clock seam for tests."""
    return time.time()


class Limiter(Protocol):
    async def hit(self, key: str, limit: int, window_s: int) -> bool:
        """Count one hit; return False when over the limit."""
        ...


class MemoryLimiter:
    def __init__(self) -> None:
        self._counts: dict[str, int] = defaultdict(int)

    async def hit(self, key: str, limit: int, window_s: int) -> bool:
        bucket = f"{key}:{int(_now() // window_s)}"
        self._counts[bucket] += 1
        return self._counts[bucket] <= limit

    def reset(self) -> None:
        self._counts.clear()


class RedisLimiter:
    def __init__(self, url: str) -> None:
        self._redis: Redis = Redis.from_url(url)

    async def hit(self, key: str, limit: int, window_s: int) -> bool:
        bucket = f"rl:{key}:{int(_now() // window_s)}"
        try:
            count = await self._redis.incr(bucket)
            if count == 1:
                await self._redis.expire(bucket, window_s)
        except Exception:
            return True  # fail open: an outage of Redis shouldn't lock everyone out
        return int(count) <= limit


_limiter: Limiter | None = None


def get_limiter() -> Limiter:
    global _limiter
    if _limiter is None:
        s = get_settings()
        _limiter = (
            MemoryLimiter() if s.rate_limit_backend == "memory" else RedisLimiter(s.redis_url)
        )
    return _limiter


async def auth_rate_limit(request: Request) -> None:
    """Dependency: N requests per minute per client IP per route."""
    ip = request.client.host if request.client else "unknown"
    ok = await get_limiter().hit(
        f"{request.url.path}:{ip}", get_settings().auth_rate_limit_per_min, 60
    )
    if not ok:
        raise AppError(429, "rate_limited", "Too many attempts. Try again in a minute.")
