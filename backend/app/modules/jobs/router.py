import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Any

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict

from app.api.deps import Ctx, SessionDep
from app.core.db import get_sessionmaker
from app.core.events import TERMINAL, event, get_bus
from app.modules.jobs import service
from app.modules.jobs.models import Job

router = APIRouter(prefix="/jobs", tags=["jobs"])


class JobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    type: str
    status: str
    progress: int
    result: dict[str, Any] | None
    error: str | None
    created_at: datetime
    updated_at: datetime


@router.post("/ping", response_model=JobRead, status_code=202)
async def ping(session: SessionDep, ctx: Ctx) -> JobRead:
    """Proves the API → Redis → worker → DB round-trip."""
    job = await service.enqueue(
        session,
        workspace_id=ctx.workspace_id,
        user_id=ctx.user.id,
        job_type="ping",
        function="ping_job",
    )
    return JobRead.model_validate(job)


@router.get("/{job_id}", response_model=JobRead)
async def get_job(job_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> JobRead:
    return JobRead.model_validate(await service.get_job(session, ctx.workspace_id, job_id))


STREAM_MAX_S = 180  # stop a stream that never finishes (the client can reconnect)


@router.get("/{job_id}/events")
async def job_events(job_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> StreamingResponse:
    """Server-Sent Events: replays every progress event of the job, then tails it.

    Each message is `data: {run_id, node, status, message, ts, content_id?}`; the
    stream ends after a `done` or `failed` event.
    """
    await service.get_job(session, ctx.workspace_id, job_id)  # 404 for other workspaces
    run = str(job_id)

    def sse(obj: dict[str, object]) -> str:
        return "data: " + json.dumps(obj) + "\n\n"

    async def stream() -> AsyncIterator[str]:
        bus = get_bus()
        after, started = "0", time.monotonic()
        while time.monotonic() - started < STREAM_MAX_S:
            items = await bus.read(run, after, block_ms=10_000)
            for entry_id, evt in items:
                after = entry_id
                yield sse(evt)
                if evt.get("status") in TERMINAL:
                    return
            if not items:
                # Events expired or the job finished long ago: answer from the job row.
                async with get_sessionmaker()() as s:
                    job = await s.get(Job, job_id)
                if job and job.status in ("done", "failed"):
                    extra = {}
                    if job.status == "done":
                        extra["content_id"] = (job.result or {}).get("content_id")
                    msg = "Draft saved" if job.status == "done" else (job.error or "Failed")
                    yield sse(event(run, "end", job.status, msg, **extra))
                    return
                yield ": keepalive\n\n"
                await asyncio.sleep(0)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
