"""Job progress events for live UI updates (SSE).

The worker appends events to a Redis Stream per job; the API's SSE endpoint
replays and tails it. Late subscribers still get every event (read from 0).
A memory bus stands in for tests.
"""

import asyncio
import json
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any, Protocol

from redis.asyncio import Redis

from app.core.config import get_settings

STREAM_TTL_S = 3600
# An "end" event with one of these closes the SSE stream.
TERMINAL = {"done", "failed", "awaiting_approval"}


def event(run_id: str, node: str, status: str, message: str, **extra: Any) -> dict[str, Any]:
    return {
        "run_id": run_id,
        "node": node,
        "status": status,
        "message": message,
        "ts": datetime.now(UTC).isoformat(),
        **extra,
    }


class EventBus(Protocol):
    async def publish(self, job_id: str, evt: dict[str, Any]) -> None: ...

    async def read(
        self, job_id: str, after: str, block_ms: int
    ) -> list[tuple[str, dict[str, Any]]]: ...


class RedisEventBus:
    def __init__(self, url: str) -> None:
        self._redis: Redis = Redis.from_url(url)

    @staticmethod
    def _key(job_id: str) -> str:
        return f"job:{job_id}:events"

    async def publish(self, job_id: str, evt: dict[str, Any]) -> None:
        key = self._key(job_id)
        await self._redis.xadd(key, {"e": json.dumps(evt)}, maxlen=500)
        await self._redis.expire(key, STREAM_TTL_S)

    async def read(
        self, job_id: str, after: str, block_ms: int
    ) -> list[tuple[str, dict[str, Any]]]:
        res = await self._redis.xread({self._key(job_id): after}, block=block_ms, count=100)
        out: list[tuple[str, dict[str, Any]]] = []
        for _stream, entries in res or []:
            for entry_id, fields in entries:
                eid = entry_id.decode() if isinstance(entry_id, bytes) else str(entry_id)
                raw = fields.get(b"e") or fields.get("e")
                out.append((eid, json.loads(raw)))
        return out


class MemoryEventBus:
    def __init__(self) -> None:
        self.streams: dict[str, list[dict[str, Any]]] = defaultdict(list)

    async def publish(self, job_id: str, evt: dict[str, Any]) -> None:
        self.streams[job_id].append(evt)

    async def read(
        self, job_id: str, after: str, block_ms: int
    ) -> list[tuple[str, dict[str, Any]]]:
        start = 0 if after in ("0", "0-0") else int(after) + 1
        items = self.streams.get(job_id, [])[start:]
        if not items and block_ms:
            await asyncio.sleep(min(block_ms, 50) / 1000)
        return [(str(start + i), e) for i, e in enumerate(items)]


_bus: EventBus | None = None


def set_bus(bus: EventBus | None) -> None:
    global _bus
    _bus = bus


def get_bus() -> EventBus:
    global _bus
    if _bus is None:
        _bus = RedisEventBus(get_settings().redis_url)
    return _bus
