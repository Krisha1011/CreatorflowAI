"""ARQ worker. Run with: arq app.workers.worker.WorkerSettings"""

import uuid
from typing import Any, ClassVar

from arq import cron, func
from arq.connections import RedisSettings
from sqlalchemy import select

from app import models as _models  # noqa: F401 - register every model
from app.ai.agents.runner import run_workflow
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.core.logging import configure_logging
from app.modules.jobs.models import Job
from app.modules.knowledge import service as knowledge
from app.modules.notifications.push import push_pending
from app.modules.publishing.service import publish_due, remind_today
from app.modules.workflows.models import WorkflowRun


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


async def _propose_from_document(document_id: uuid.UUID) -> None:
    """A new brand document may change the profile: queue a brand check (proposals only)."""
    from app.modules.knowledge.models import KnowledgeDocument
    from app.modules.onboarding.proposals import start_update

    async with get_sessionmaker()() as session:
        doc = await session.get(KnowledgeDocument, document_id)
        if doc is None:
            return
        await start_update(
            session,
            workspace_id=doc.workspace_id,
            brand_id=doc.brand_id,
            user_id=doc.created_by,
            source="document",
            source_ref=doc.filename,
            extra={"document_id": str(doc.id)},
        )


async def ingest_document_job(_ctx: dict[str, Any], job_id: str, document_id: str) -> str:
    """Extract → chunk → embed → index one uploaded brand document."""
    await _set(job_id, status="running", progress=10)
    async with get_sessionmaker()() as session:
        doc = await knowledge.run_ingestion(session, uuid.UUID(document_id))
        status, error, chunks = doc.status, doc.error, doc.chunk_count
    if status == "ready":
        await _set(job_id, status="done", progress=100, result={"chunks": chunks})
        await _propose_from_document(uuid.UUID(document_id))
    else:
        await _set(job_id, status="failed", error=error)
    return status


async def run_workflow_job(
    _ctx: dict[str, Any], run_id: str, resume: dict[str, Any] | None = None
) -> str:
    """Run the agent graph for one run (or resume it after an approval decision)."""
    return await run_workflow(uuid.UUID(run_id), resume=resume)


async def illustrate_job(
    _ctx: dict[str, Any],
    content_id: str,
    slot: int | None = None,
    feedback: str | None = None,
    mode: str = "new",
) -> str:
    """Remake a post's image(s), or one slide's (Regenerate image), with the team's notes."""
    from app.ai.images.creative import illustrate

    outcome = await illustrate(
        uuid.UUID(content_id), slot=slot, node="regenerate", feedback=feedback, mode=mode
    )
    return outcome.error or f"made {outcome.made}"


async def reel_prepare_job(_ctx: dict[str, Any], project_id: str) -> str:
    """Reel editor: preview copies and thumbnails, then the AI suggestions."""
    from app.modules.reels import jobs as reels

    return await reels.prepare(uuid.UUID(project_id))


async def reel_ai_job(_ctx: dict[str, Any], project_id: str) -> str:
    """Reel editor: new AI suggestions (hooks, caption, best moments, cover)."""
    from app.modules.reels import jobs as reels

    return await reels.run_ai(uuid.UUID(project_id))


async def reel_add_clips_job(_ctx: dict[str, Any], project_id: str) -> str:
    """Reel editor: clips added while editing get previews and join the timeline."""
    from app.modules.reels import jobs as reels

    return await reels.add_clips(uuid.UUID(project_id))


async def reel_subtitles_job(_ctx: dict[str, Any], project_id: str) -> str:
    """Reel editor: the AI writes timed subtitles for what is said."""
    from app.modules.reels import jobs as reels

    return await reels.run_subtitles(uuid.UUID(project_id))


async def reel_render_job(ctx: dict[str, Any], project_id: str, user_id: str | None = None) -> str:
    """Reel editor: make the finished MP4, one reel at a time."""
    from app.modules.reels import jobs as reels

    return await reels.render(
        uuid.UUID(project_id), uuid.UUID(user_id) if user_id else None, ctx.get("redis")
    )


async def ai_reel_script_job(_ctx: dict[str, Any], project_id: str) -> str:
    """AI reel: the AI writes the script from the person's description."""
    from app.modules.reels import ai_jobs

    return await ai_jobs.write_script(uuid.UUID(project_id))


async def ai_reel_build_job(
    ctx: dict[str, Any], project_id: str, user_id: str | None = None
) -> str:
    """AI reel: pictures and the AI voice for every scene, then the render is queued."""
    from app.modules.reels import ai_jobs

    return await ai_jobs.build(uuid.UUID(project_id), uuid.UUID(user_id) if user_id else None)


async def purge_reel_uploads_job(_ctx: dict[str, Any]) -> dict[str, int]:
    """Daily: clear raw uploads of reels published more than a week ago (the MP4 stays)."""
    from app.modules.reels import jobs as reels

    return {"cleared": await reels.purge_raw()}


async def publish_due_job(_ctx: dict[str, Any]) -> dict[str, int]:
    """Every minute: posts whose time has come (published, or a "time to post" reminder
    in hand-off mode), the morning "posting today" reminder, then phone notifications."""
    counts = await publish_due()
    counts["told_today"] = await remind_today()
    counts["pushed"] = await push_pending()
    return counts


async def weekly_competitor_check_job(_ctx: dict[str, Any]) -> dict[str, int]:
    """Every day: analyse again the brands whose last competitor analysis is a week old."""
    from app.modules.competitors.insight_service import start_due_analyses

    return {"started": await start_due_analyses()}


async def instagram_check_job(_ctx: dict[str, Any]) -> dict[str, int]:
    """Nightly and at start: ask Meta whether each saved Instagram login still works, so a
    broken one shows "Reconnect" (and owners are told) before a post or onboarding needs it."""
    from app.modules.integrations import instagram
    from app.modules.integrations.service import check_all

    if not instagram.configured():
        return {"needs_reconnect": 0}
    async with get_sessionmaker()() as s:
        return {"needs_reconnect": await check_all(s)}


async def clean_workspace_job(
    _ctx: dict[str, Any], workspace_id: str, brand_ids: list[str], run_ids: list[str]
) -> dict[str, int]:
    """After an account is deleted: its workspace's stored files and saved agent runs."""
    from app.modules.auth.deletion import clean_workspace

    return {"deleted": await clean_workspace(workspace_id, brand_ids, run_ids)}


async def purge_competitor_posts_job(_ctx: dict[str, Any]) -> dict[str, int]:
    """Daily: delete competitor captions older than 30 days (insights evidence and the
    originality check only use recent ones)."""
    from app.modules.competitors.insight_service import purge_old_posts

    async with get_sessionmaker()() as s:
        return {"deleted": await purge_old_posts(s)}


async def startup(ctx: dict[str, Any]) -> None:
    """Pick up runs that were mid-flight when the worker last stopped.

    Their LangGraph checkpoint lets them continue from the last finished node. The
    ARQ job id matches the original one, so a run ARQ is already retrying isn't
    enqueued twice.
    """
    configure_logging(get_settings().log_level)
    async with get_sessionmaker()() as session:
        stuck = (
            await session.scalars(
                select(WorkflowRun).where(WorkflowRun.status.in_(["queued", "running"]))
            )
        ).all()
    from app.modules.reels import ai_jobs
    from app.modules.reels.jobs import adding, recover

    preparing = await recover()  # renders cut off by the restart are marked failed
    await ai_jobs.recover()  # AI reel scripts and builds too
    redis = ctx.get("redis")
    if redis is None:
        return
    for project_id in preparing:
        await redis.enqueue_job(
            "reel_prepare_job", str(project_id), _job_id=f"reel-prepare:{project_id}:restart"
        )
    for project_id in await adding():
        await redis.enqueue_job(
            "reel_add_clips_job", str(project_id), _job_id=f"reel-add:{project_id}:restart"
        )
    for run in stuck:
        if run.approval_status in ("approved", "changes_requested"):
            # A reviewer already decided: replay that decision.
            action = "approve" if run.approval_status == "approved" else "request-changes"
            decision = {
                "action": action,
                "comment": run.review_comment,
                "user_id": str(run.reviewed_by) if run.reviewed_by else None,
            }
            await redis.enqueue_job(
                "run_workflow_job", str(run.id), _job_id=f"run:{run.id}:resume", resume=decision
            )
        else:
            await redis.enqueue_job("run_workflow_job", str(run.id), _job_id=f"run:{run.id}")


class WorkerSettings:
    functions: ClassVar[list[Any]] = [
        ping_job,
        ingest_document_job,
        run_workflow_job,
        illustrate_job,
        reel_prepare_job,
        reel_ai_job,
        reel_subtitles_job,
        reel_add_clips_job,
        ai_reel_script_job,
        clean_workspace_job,
        func(ai_reel_build_job, timeout=1800, max_tries=1),
        # Waiting for another reel to finish counts toward the timeout, so it is long.
        func(reel_render_job, timeout=3600, max_tries=1),
    ]
    cron_jobs: ClassVar[list[Any]] = [
        cron(purge_reel_uploads_job, hour=3, minute=45, second=0),  # type: ignore[arg-type]
        cron(publish_due_job, second=0, run_at_startup=True),  # type: ignore[arg-type]
        cron(purge_competitor_posts_job, hour=3, minute=30, second=0),  # type: ignore[arg-type]
        cron(weekly_competitor_check_job, hour=4, minute=0, second=0),  # type: ignore[arg-type]
        cron(instagram_check_job, hour=5, minute=0, second=0, run_at_startup=True),  # type: ignore[arg-type]
    ]
    on_startup = startup
    job_timeout = 1200  # a campaign run drafts several posts and makes their images
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
