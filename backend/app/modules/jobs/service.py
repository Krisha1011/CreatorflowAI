import uuid
from typing import Any

from arq.connections import ArqRedis, RedisSettings, create_pool
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.modules.jobs.models import Job

_pool: ArqRedis | None = None


async def get_pool() -> ArqRedis:
    global _pool
    if _pool is None:
        _pool = await create_pool(RedisSettings.from_dsn(get_settings().redis_url))
    return _pool


async def enqueue(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    job_type: str,
    function: str,
    input: dict[str, Any] | None = None,
    **kwargs: Any,
) -> Job:
    """Insert a jobs row, commit, then hand it to the ARQ worker (keyed by job id)."""
    job = Job(
        workspace_id=workspace_id,
        created_by=user_id,
        type=job_type,
        status="queued",
        input=input,
    )
    session.add(job)
    await session.commit()
    await session.refresh(job)
    try:
        pool = await get_pool()
        await pool.enqueue_job(function, str(job.id), _job_id=str(job.id), **kwargs)
    except Exception as exc:
        job.status, job.error = "failed", "Queue unavailable"
        await session.commit()
        raise AppError(503, "queue_unavailable", "Background queue is unavailable") from exc
    return job


async def get_job(session: AsyncSession, workspace_id: uuid.UUID, job_id: uuid.UUID) -> Job:
    job = await session.scalar(
        select(Job).where(Job.id == job_id, Job.workspace_id == workspace_id)
    )
    if not job:
        raise AppError(404, "not_found", "Job not found")
    return job
