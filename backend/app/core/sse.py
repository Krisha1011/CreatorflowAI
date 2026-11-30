"""Server-Sent Events for job/run progress: replay what happened, then tail it."""

import json
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

from fastapi.responses import StreamingResponse

from app.core.events import TERMINAL, get_bus

STREAM_MAX_S = 180  # stop a stream that never finishes (the client can reconnect)

Fallback = Callable[[], Awaitable[dict[str, Any] | None]]


def _sse(obj: dict[str, Any]) -> str:
    return "data: " + json.dumps(obj) + "\n\n"


def event_stream(key: str, fallback: Fallback) -> StreamingResponse:
    """Each message is `data: {run_id, node, status, message, ts, ...}`.

    The stream ends after a terminal event. When no events arrive (they expired, or
    the work finished long ago), `fallback` answers from the database row instead.
    """

    async def stream() -> AsyncIterator[str]:
        bus = get_bus()
        after, started = "0", time.monotonic()
        while time.monotonic() - started < STREAM_MAX_S:
            items = await bus.read(key, after, block_ms=10_000)
            for entry_id, evt in items:
                after = entry_id
                yield _sse(evt)
                if evt.get("node") == "end" and evt.get("status") in TERMINAL:
                    return
            if not items:
                final = await fallback()
                if final is not None:
                    yield _sse(final)
                    return
                yield ": keepalive\n\n"

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
