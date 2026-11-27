"""ARQ worker. Run with: arq app.workers.worker.WorkerSettings"""

import uuid
from typing import Any, ClassVar

from arq.connections import RedisSettings

from app import models as _models  # noqa: F401 - register every model
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.core.logging import configure_logging
from app.modules.content.generation import run_generation
from app.modules.jobs.models import Job
from app.modules.knowledge import service as knowledge


async def _set(job_id: str, **fields: Any) -> None:
    async with get_sessionmaker()() as session:
        job = await session.get(Job, uuid.UUID(job_id))
        if job:
            for k, v in fields.items():
                setattr(job, k, v)
            await session.commit()


async def ping_job(_ctx: dict[str, Any], job_id: str) -> str:
    """Proves the API -> Redis -> worker -> DB round-trip."""
    await _set(job_id, status="running", progress=50)
    await _set(job_id, status="done", progress=100, result={"pong": True})
    return "pong"


async def ingest_document_job(_ctx: dict[str, Any], job_id: str, document_id: str) -> str:
    """Extract → chunk → embed → index one uploaded brand document."""
    await _set(job_id, status="running", progress=10)
    async with get_sessionmaker()() as session:
        doc = await knowledge.run_ingestion(session, uuid.UUID(document_id))
        status, error, chunks = doc.status, doc.error, doc.chunk_count
    if status == "ready":
        await _set(job_id, status="done", progress=100, result={"chunks": chunks})
    else:
        await _set(job_id, status="failed", error=error)
    return status


async def generate_content_job(_ctx: dict[str, Any], job_id: str) -> str:
    """Brief -> brand context -> Gemini draft -> validation -> saved draft."""
    async with get_sessionmaker()() as session:
        asset = await run_generation(session, uuid.UUID(job_id))
    return "done" if asset else "failed"


async def startup(_ctx: dict[str, Any]) -> None:
    configure_logging(get_settings().log_level)


class WorkerSettings:
    functions: ClassVar[list[Any]] = [ping_job, ingest_document_job, generate_content_job]
    on_startup = startup
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
