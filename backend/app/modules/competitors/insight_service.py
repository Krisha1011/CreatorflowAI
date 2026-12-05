"""Competitor insights: start an analysis, read the results, and mark post ideas used or
dismissed. The analysis itself is the competitor_insights agent (ai/agents/insights.py)."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.guardrails.originality import Originals
from app.core.errors import AppError
from app.modules.brands.service import get_brand
from app.modules.competitors.models import (
    Competitor,
    CompetitorPost,
    CompetitorReport,
    ContentIdea,
)
from app.modules.competitors.schemas import (
    AccountStats,
    CompetitorInsight,
    DiscoveryRun,
    Evidence,
    Gap,
    IdeaRead,
    InsightsRead,
    OwnInsight,
    Point,
)
from app.modules.competitors.service import ACTIVE_RUN, latest_run
from app.modules.integrations.service import get_account
from app.modules.jobs import service as jobs
from app.modules.workflows.models import WorkflowRun

INTENT = "competitor_insights"
ANALYSE_EVERY = timedelta(minutes=15)  # unless the followed competitors changed
EXCERPT = 140  # characters of a competitor caption shown next to a top post
POST_DAYS = 30  # competitor captions are kept (and checked against) this long


async def _followed(session: AsyncSession, brand_id: uuid.UUID) -> list[Competitor]:
    return list(
        (
            await session.scalars(
                select(Competitor)
                .where(
                    Competitor.brand_id == brand_id,
                    Competitor.status == "tracked",
                    Competitor.username.is_not(None),
                )
                .order_by(Competitor.score.desc())
            )
        ).all()
    )


def _stale(run: WorkflowRun | None, followed: list[Competitor]) -> bool:
    if run is None or run.status != "completed":
        return bool(followed)
    before = set((run.request or {}).get("usernames") or [])
    return before != {c.username for c in followed}


def _next(run: WorkflowRun | None, stale: bool) -> datetime | None:
    """When "Analyse" works again: now (None) if the followed list changed or it's been long
    enough since the last analysis."""
    if run is None or stale or run.status != "completed" or run.finished_at is None:
        return None
    at = run.finished_at + ANALYSE_EVERY
    return at if at > datetime.now(UTC) else None


async def start_analysis(
    session: AsyncSession, *, workspace_id: uuid.UUID, brand_id: uuid.UUID, user_id: uuid.UUID
) -> WorkflowRun:
    """Queue an analysis of the followed competitors (one at a time per brand)."""
    brand = await get_brand(session, workspace_id, brand_id)
    if await get_account(session, workspace_id, "instagram") is None:
        raise AppError(409, "instagram_needed", "Connect Instagram in Settings first.")
    followed = await _followed(session, brand_id)
    if not followed:
        raise AppError(
            409, "nothing_followed", "Follow at least one competitor with an Instagram account."
        )
    run = await latest_run(session, workspace_id, brand_id, INTENT)
    if run and run.status in ACTIVE_RUN:
        return run
    if at := _next(run, _stale(run, followed)):
        minutes = max(1, round((at - datetime.now(UTC)).total_seconds() / 60))
        raise AppError(
            429,
            "too_soon",
            f"These competitors were just analysed. Try again in {minutes} minute"
            f"{'' if minutes == 1 else 's'}, or follow a different one.",
        )
    run = WorkflowRun(
        workspace_id=workspace_id,
        brand_id=brand.id,
        created_by=user_id,
        intent=INTENT,
        title=f"Analysing {len(followed)} competitor{'' if len(followed) == 1 else 's'}",
        request={"usernames": sorted(str(c.username) for c in followed)},
        trace_id=uuid.uuid4().hex,
    )
    session.add(run)
    await session.commit()
    await session.refresh(run)
    pool = await jobs.get_pool()
    try:
        await pool.enqueue_job("run_workflow_job", str(run.id), _job_id=f"run:{run.id}")
    except Exception:  # the queue being down must not break the page
        run.status, run.error = "failed", "Queue unavailable"
        await session.commit()
    return run


def _stats(raw: dict[str, Any]) -> AccountStats:
    s = dict(raw or {})
    s["top"] = [
        {**p, "caption": " ".join(str(p.get("caption") or "").split())[:EXCERPT]}
        for p in s.get("top") or []
    ]
    try:
        return AccountStats.model_validate(s)
    except ValidationError:
        return AccountStats()


def _points(raw: Any) -> list[Point]:
    return [Point.model_validate(p) for p in raw or [] if isinstance(p, dict)]


def read_idea(i: ContentIdea) -> IdeaRead:
    return IdeaRead(
        id=i.id,
        title=i.title,
        format=i.format,
        hook=i.hook,
        brief=i.brief,
        why=i.why,
        evidence=[Evidence.model_validate(e) for e in i.evidence or []],
        product_id=i.product_id,
        product_name=i.product_name,
        status=i.status,
        created_at=i.created_at,
    )


async def insights(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> InsightsRead:
    await get_brand(session, workspace_id, brand_id)  # 404 for another workspace's brand
    run = await latest_run(session, workspace_id, brand_id, INTENT)
    followed = await _followed(session, brand_id)
    by_id = {c.id: c for c in followed}
    reports = (
        await session.scalars(
            select(CompetitorReport).where(
                CompetitorReport.workspace_id == workspace_id,
                CompetitorReport.brand_id == brand_id,
            )
        )
    ).all()
    own = next((r for r in reports if r.competitor_id is None), None)
    competitors = [
        CompetitorInsight(
            competitor_id=c.id,
            username=str(c.username),
            name=c.name or str(c.username),
            picture_url=c.picture_url,
            stats=_stats(r.stats),
            themes=_points(r.insights.get("themes")),
            hooks=_points(r.insights.get("hooks")),
            offers=_points(r.insights.get("offers")),
            tone=str(r.insights.get("tone") or ""),
            visual_style=str(r.insights.get("visual_style") or ""),
        )
        for r in reports
        if r.competitor_id is not None and (c := by_id.get(r.competitor_id)) is not None
    ]
    ideas = (
        await session.scalars(
            select(ContentIdea)
            .where(
                ContentIdea.workspace_id == workspace_id,
                ContentIdea.brand_id == brand_id,
                ContentIdea.status != "dismissed",
            )
            .order_by(ContentIdea.status, ContentIdea.created_at.desc())
        )
    ).all()
    stale = _stale(run, followed)
    return InsightsRead(
        run=DiscoveryRun(id=run.id, status=run.status, error=run.error, created_at=run.created_at)
        if run
        else None,
        analysed_at=own.created_at if own else None,
        stale=stale,
        next_analysis_at=_next(run, stale),
        own=OwnInsight(username=own.username, stats=_stats(own.stats)) if own else None,
        competitors=competitors,
        gaps=[Gap.model_validate(g) for g in (own.insights.get("gaps") if own else None) or []],
        ideas=[read_idea(i) for i in ideas],
    )


async def set_idea_status(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    idea_id: uuid.UUID,
    status: str,
) -> ContentIdea:
    i = await session.get(ContentIdea, idea_id)
    if i is None or i.workspace_id != workspace_id or i.brand_id != brand_id:
        raise AppError(404, "not_found", "Idea not found")
    i.status = status
    await session.commit()
    await session.refresh(i)
    return i


async def originals(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> Originals:
    """What the originality check compares drafts with: the stored competitor captions
    (fresh ones only) and the names and handles of the competitors we follow."""
    since = datetime.now(UTC) - timedelta(days=POST_DAYS)
    rows = (
        await session.execute(
            select(CompetitorPost.caption, Competitor.username)
            .join(Competitor, Competitor.id == CompetitorPost.competitor_id)
            .where(
                CompetitorPost.workspace_id == workspace_id,
                CompetitorPost.brand_id == brand_id,
                CompetitorPost.created_at >= since,
            )
        )
    ).all()
    names = (
        await session.execute(
            select(Competitor.username, Competitor.name).where(
                Competitor.workspace_id == workspace_id,
                Competitor.brand_id == brand_id,
                Competitor.status == "tracked",
            )
        )
    ).all()
    return Originals(
        captions=[(cap, user or "") for cap, user in rows if cap],
        names=[(user or "", name or "") for user, name in names],
    )


async def purge_old_posts(session: AsyncSession) -> int:
    """Delete competitor captions older than POST_DAYS (run daily by the worker)."""
    since = datetime.now(UTC) - timedelta(days=POST_DAYS)
    res = await session.execute(delete(CompetitorPost).where(CompetitorPost.created_at < since))
    await session.commit()
    return int(res.rowcount or 0)  # type: ignore[attr-defined]
