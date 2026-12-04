"""Create, list and review workflow runs. The graph itself runs in the worker."""

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.errors import AppError
from app.core.logging import request_id_ctx
from app.modules.brands.service import get_brand
from app.modules.content.models import ContentAsset, LLMCall
from app.modules.content.schemas import MVP_FORMATS, ContentRead
from app.modules.jobs import service as jobs
from app.modules.workflows.models import WorkflowRun, WorkflowStep
from app.modules.workflows.schemas import (
    CampaignRunIn,
    RunDetail,
    RunRead,
    SinglePostRunIn,
    SlotProposal,
    StepRead,
    Strategy,
)

FORMAT_TITLE = {
    "social_caption": "Caption",
    "carousel_outline": "Carousel",
    "linkedin_post": "LinkedIn post",
}


def _title(data: SinglePostRunIn | CampaignRunIn) -> str:
    text = data.brief if isinstance(data, SinglePostRunIn) else data.objective
    first = text.strip().splitlines()[0]
    prefix = (
        FORMAT_TITLE.get(data.format, "Post")
        if isinstance(data, SinglePostRunIn)
        else f"Campaign · {data.posts} posts"
    )
    return f"{prefix}: {first}"[:200]


async def _enqueue(run: WorkflowRun, job_id: str, **kwargs: Any) -> None:
    pool = await jobs.get_pool()  # module lookup: tests swap in a fake queue
    await pool.enqueue_job("run_workflow_job", str(run.id), _job_id=job_id, **kwargs)


async def create_run(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    data: SinglePostRunIn | CampaignRunIn,
) -> WorkflowRun:
    if isinstance(data, SinglePostRunIn):
        if data.format not in MVP_FORMATS:
            raise AppError(
                422,
                "format_unavailable",
                "This format isn't available yet. Use a caption, carousel or LinkedIn post.",
            )
        if data.format == "linkedin_post" and data.platform != "linkedin":
            raise AppError(422, "validation_error", "LinkedIn posts must target LinkedIn.")
    await get_brand(session, workspace_id, data.brand_id)  # 404 for another workspace's brand
    new_campaign = None
    if isinstance(data, CampaignRunIn):
        from app.modules.campaigns import service as campaigns

        if data.campaign_id:
            camp = await campaigns.get_campaign(session, workspace_id, data.campaign_id)
            if camp.brand_id != data.brand_id:
                raise AppError(422, "validation_error", "The campaign belongs to another brand")
        else:
            # Every multi-post run belongs to a campaign: its posts are reviewed together.
            new_campaign = await campaigns.create_for_run(session, workspace_id, user_id, data)
            data = data.model_copy(update={"campaign_id": new_campaign.id})
    run = WorkflowRun(
        workspace_id=workspace_id,
        brand_id=data.brand_id,
        created_by=user_id,
        intent=data.intent,
        title=_title(data),
        status="queued",
        approval_status="none",
        request=data.model_dump(mode="json", exclude={"intent", "brand_id"}),
        result={},
        trace_id=request_id_ctx.get() or uuid.uuid4().hex,
    )
    session.add(run)
    await session.flush()
    if new_campaign is not None:
        new_campaign.run_id = run.id
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="start",
        entity="workflow_run",
        entity_id=run.id,
        diff={"intent": data.intent},
    )
    await session.commit()
    await session.refresh(run)
    try:
        await _enqueue(run, f"run:{run.id}")
    except Exception as exc:
        run.status, run.error = "failed", "Queue unavailable"
        await session.commit()
        raise AppError(503, "queue_unavailable", "Background queue is unavailable") from exc
    return run


async def create_revision_run(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    asset: ContentAsset,
    feedback: str,
) -> WorkflowRun:
    """An agent run that rewrites one sent-back draft from the reviewer's request."""
    busy = await session.scalar(
        select(WorkflowRun.id).where(
            WorkflowRun.workspace_id == workspace_id,
            WorkflowRun.intent == "revise",
            WorkflowRun.status.in_(["queued", "running"]),
            WorkflowRun.request["content_id"].astext == str(asset.id),
        )
    )
    if busy:
        raise AppError(409, "revision_running", "The AI is already revising this post")
    run = WorkflowRun(
        workspace_id=workspace_id,
        brand_id=asset.brand_id,
        created_by=user_id,
        intent="revise",
        title=f"Revision: {asset.title}"[:200],
        status="queued",
        approval_status="none",
        request={"content_id": str(asset.id), "feedback": feedback},
        result={"content_ids": [str(asset.id)]},
        trace_id=request_id_ctx.get() or uuid.uuid4().hex,
    )
    session.add(run)
    await session.flush()
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="start",
        entity="workflow_run",
        entity_id=run.id,
        diff={"intent": "revise", "content_id": str(asset.id)},
    )
    await session.commit()
    await session.refresh(run)
    try:
        await _enqueue(run, f"run:{run.id}")
    except Exception as exc:
        run.status, run.error = "failed", "Queue unavailable"
        await session.commit()
        raise AppError(503, "queue_unavailable", "Background queue is unavailable") from exc
    return run


async def get_run(session: AsyncSession, workspace_id: uuid.UUID, run_id: uuid.UUID) -> WorkflowRun:
    run = await session.scalar(
        select(WorkflowRun).where(
            WorkflowRun.id == run_id, WorkflowRun.workspace_id == workspace_id
        )
    )
    if not run:
        raise AppError(404, "not_found", "Run not found")
    return run


async def cost_split(
    session: AsyncSession, run_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[float, float]]:
    """Each run's (text model, image model) cost, from its recorded model calls."""
    if not run_ids:
        return {}
    is_image = LLMCall.purpose == "image_generate"
    rows = await session.execute(
        select(
            LLMCall.run_id,
            func.coalesce(func.sum(LLMCall.cost_usd).filter(~is_image), 0),
            func.coalesce(func.sum(LLMCall.cost_usd).filter(is_image), 0),
        )
        .where(LLMCall.run_id.in_(run_ids))
        .group_by(LLMCall.run_id)
    )
    return {rid: (float(t), float(i)) for rid, t, i in rows.all() if rid}


def to_read(run: WorkflowRun, split: tuple[float, float] | None = None) -> RunRead:
    end = run.finished_at
    start = run.started_at
    duration = int((end - start).total_seconds() * 1000) if end and start else None
    total = float(run.cost_usd or 0)
    # Runs from before calls were recorded per run count as text.
    text, image = split or (total, 0.0)
    return RunRead(
        id=run.id,
        intent=run.intent,
        status=run.status,
        approval_status=run.approval_status,
        brand_id=run.brand_id,
        title=run.title,
        started_at=start or run.created_at,
        duration_ms=duration,
        total_tokens=run.total_tokens,
        cost_usd=float(run.cost_usd or 0),
        text_cost_usd=round(text, 6),
        image_cost_usd=round(image, 6),
        trace_id=run.trace_id,
    )


async def list_runs(
    session: AsyncSession, workspace_id: uuid.UUID, statuses: list[str] | None, limit: int
) -> list[RunRead]:
    stmt = select(WorkflowRun).where(WorkflowRun.workspace_id == workspace_id)
    if statuses:
        stmt = stmt.where(WorkflowRun.status.in_(statuses))
    runs = (await session.scalars(stmt.order_by(WorkflowRun.created_at.desc()).limit(limit))).all()
    split = await cost_split(session, [r.id for r in runs])
    return [to_read(r, split.get(r.id)) for r in runs]


async def detail(session: AsyncSession, run: WorkflowRun) -> RunDetail:
    steps = (
        await session.scalars(
            select(WorkflowStep)
            .where(WorkflowStep.run_id == run.id)
            .order_by(WorkflowStep.started_at, WorkflowStep.created_at)
        )
    ).all()
    result = run.result or {}
    ids = [uuid.UUID(i) for i in result.get("content_ids", [])]
    drafts: list[ContentAsset] = []
    if ids:
        rows = (
            await session.scalars(
                select(ContentAsset).where(
                    ContentAsset.workspace_id == run.workspace_id,
                    ContentAsset.id.in_(ids),
                    ContentAsset.deleted_at.is_(None),
                )
            )
        ).all()
        order = {cid: i for i, cid in enumerate(ids)}
        drafts = sorted(rows, key=lambda a: order[a.id])
    return RunDetail(
        **to_read(run, (await cost_split(session, [run.id])).get(run.id)).model_dump(),
        request=run.request,
        campaign_id=campaign_id_of(run),
        error=run.error,
        review_comment=run.review_comment,
        llm_calls=run.llm_calls,
        steps=[StepRead.model_validate(s) for s in steps],
        drafts=[ContentRead.model_validate(a) for a in drafts],
        strategy=Strategy.model_validate(result["strategy"]) if result.get("strategy") else None,
        schedule_proposal=[
            SlotProposal.model_validate(p) for p in result.get("schedule_proposal", [])
        ],
    )


async def accept_schedule(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, run_id: uuid.UUID
) -> WorkflowRun:
    """Turn the Calendar agent's proposal into real slots: approved -> scheduled."""
    from datetime import UTC, datetime

    from app.modules.content.service import media_problem, set_status

    run = await get_run(session, workspace_id, run_id)
    proposal = (run.result or {}).get("schedule_proposal") or []
    if not proposal:
        raise AppError(409, "no_proposal", "This run has no schedule to accept")
    now = datetime.now(UTC)
    by_id = {uuid.UUID(p["content_id"]): datetime.fromisoformat(p["slot"]) for p in proposal}
    rows = (
        await session.scalars(
            select(ContentAsset).where(
                ContentAsset.workspace_id == workspace_id,
                ContentAsset.id.in_(list(by_id)),
                ContentAsset.deleted_at.is_(None),
            )
        )
    ).all()
    scheduled = 0
    for a in rows:
        slot = by_id[a.id].astimezone(UTC)
        if a.status != "approved" or slot <= now or a.validation.get("errors"):
            continue  # edited since, already scheduled, or the slot has passed
        if media_problem(a):
            continue  # its image isn't ready; it can be scheduled once it is
        a.scheduled_at = slot
        set_status(session, a, "scheduled", actor_id=user_id, note="accepted agent schedule")
        scheduled += 1
    if not scheduled:
        raise AppError(409, "nothing_to_schedule", "None of these posts can be scheduled now")
    run.result = {**(run.result or {}), "scheduled": scheduled}
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="schedule",
        entity="workflow_run",
        entity_id=run.id,
        diff={"scheduled": scheduled},
    )
    await session.commit()
    await session.refresh(run)
    return run


def campaign_id_of(run: WorkflowRun) -> uuid.UUID | None:
    cid = (run.request or {}).get("campaign_id")
    return uuid.UUID(cid) if cid else None


async def decide(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    run_id: uuid.UUID,
    action: str,
    comment: str | None,
) -> WorkflowRun:
    """A decision on a campaign run is a decision on its campaign (all its posts)."""
    run = await get_run(session, workspace_id, run_id)
    cid = campaign_id_of(run)
    if cid is None:
        return await resume(session, workspace_id, user_id, run_id, action, comment)
    from app.modules.campaigns import service as campaigns

    await campaigns.decide(session, workspace_id, user_id, cid, action, comment)
    await session.refresh(run)
    return run


async def resume(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    run_id: uuid.UUID,
    action: str,
    comment: str | None,
) -> WorkflowRun:
    """Hand a paused run its decision; the worker resumes the graph."""
    run = await get_run(session, workspace_id, run_id)
    if run.status != "awaiting_approval":
        raise AppError(409, "invalid_transition", f"This run is {run.status.replace('_', ' ')}")
    note = (comment or "").strip() or None
    run.status = "queued"
    run.approval_status = "approved" if action == "approve" else "changes_requested"
    run.review_comment = note
    run.reviewed_by = user_id
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action=action,
        entity="workflow_run",
        entity_id=run.id,
        diff={"comment": note},
    )
    await session.commit()
    await session.refresh(run)
    decision = {"action": action, "comment": note, "user_id": str(user_id)}
    try:
        await _enqueue(run, f"run:{run.id}:resume", resume=decision)
    except Exception as exc:
        run.status, run.approval_status = "awaiting_approval", "pending"
        await session.commit()
        raise AppError(503, "queue_unavailable", "Background queue is unavailable") from exc
    return run
