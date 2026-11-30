import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict

from app.api.deps import Ctx, SessionDep
from app.core.db import get_sessionmaker
from app.core.events import event
from app.core.sse import event_stream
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


@router.get("/{job_id}/events")
async def job_events(job_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> StreamingResponse:
    """Server-Sent Events: replays every progress event of the job, then tails it."""
    await service.get_job(session, ctx.workspace_id, job_id)  # 404 for other workspaces
    key = str(job_id)

    async def fallback() -> dict[str, Any] | None:
        async with get_sessionmaker()() as s:
            job = await s.get(Job, job_id)
        if job and job.status in ("done", "failed"):
            msg = "Done" if job.status == "done" else (job.error or "Failed")
            return event(key, "end", job.status, msg)
        return None

    return event_stream(key, fallback)
