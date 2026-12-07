"""Competitor insights: start an analysis (by the owner, or by itself every week), read the
results, and act on post ideas (use a ready-made post, dismiss an idea). The analysis itself
is the competitor_insights agent (ai/agents/insights.py)."""

import logging
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.guardrails.content_checks import BrandRules, validate_draft
from app.ai.guardrails.originality import Originals
from app.core.audit import audit
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.signing import signed_url
from app.modules.brands.service import get_brand, latest_guidelines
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
    Move,
    OwnInsight,
    Point,
    ReadyPost,
)
from app.modules.competitors.service import ACTIVE_RUN, latest_run, lock_brand
from app.modules.content.models import ContentAsset, ContentStatusHistory, ContentVersion
from app.modules.content.schemas import DraftPayload
from app.modules.integrations.models import SocialAccount
from app.modules.integrations.service import get_account
from app.modules.jobs import service as jobs
from app.modules.workflows.models import WorkflowRun

log = logging.getLogger(__name__)

INTENT = "competitor_insights"
ANALYSE_EVERY = timedelta(minutes=15)  # unless the followed competitors changed
AUTO_EVERY = timedelta(days=7)  # the analysis runs again by itself
# The daily job runs at 04:00; a run finished at 04:00:02 a week ago (or a manual one at
# noon) still counts as a week old, instead of waiting for day 8.
AUTO_SLACK = timedelta(hours=12)
EXCERPT = 140  # characters of a competitor caption shown next to a top post
POST_DAYS = 30  # competitor captions are kept (and checked against) this long
ORPHAN_AFTER = timedelta(hours=6)  # a stored picture no post uses, older than this, goes
API = "/api/v1"
_THUMB = re.compile(r"^competitors/([0-9a-f-]{36})/([A-Za-z0-9_-]{1,40})\.jpg$")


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


async def _last_done(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> WorkflowRun | None:
    """The last analysis that finished: what the page shows comes from it."""
    run: WorkflowRun | None = await session.scalar(
        select(WorkflowRun)
        .where(
            WorkflowRun.workspace_id == workspace_id,
            WorkflowRun.brand_id == brand_id,
            WorkflowRun.intent == INTENT,
            WorkflowRun.status == "completed",
        )
        .order_by(WorkflowRun.created_at.desc())
        .limit(1)
    )
    return run


def _stale(done: WorkflowRun | None, followed: list[Competitor]) -> bool:
    """Do we follow other competitors than the last finished analysis looked at?"""
    if done is None:
        return bool(followed)
    before = set((done.request or {}).get("usernames") or [])
    return before != {c.username for c in followed}


def _next(run: WorkflowRun | None, stale: bool) -> datetime | None:
    """When "Analyse" works again: now (None) if the followed list changed or it's been long
    enough since the last analysis. A run that failed after spending model calls counts too
    (so a late failure can't be restarted over and over); one that failed before (e.g.
    Instagram refused) can be retried straight away."""
    if run is None or stale or run.finished_at is None:
        return None
    if run.status == "failed" and not run.llm_calls:
        return None
    if run.status not in ("completed", "failed"):
        return None
    at = run.finished_at + ANALYSE_EVERY
    return at if at > datetime.now(UTC) else None


async def _queue(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID | None,
    followed: list[Competitor],
    auto: bool = False,
) -> WorkflowRun:
    n = len(followed)
    run = WorkflowRun(
        workspace_id=workspace_id,
        brand_id=brand_id,
        created_by=user_id,
        intent=INTENT,
        title=f"{'Weekly check of' if auto else 'Analysing'} {n} competitor{'' if n == 1 else 's'}",
        request={"usernames": sorted(str(c.username) for c in followed), "auto": auto},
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
    await lock_brand(session, brand_id, INTENT)  # released when the new run is committed
    run = await latest_run(session, workspace_id, brand_id, INTENT)
    if run and run.status in ACTIVE_RUN:
        return run
    done = (
        run
        if run and run.status == "completed"
        else await _last_done(session, workspace_id, brand_id)
    )
    if at := _next(run, _stale(done, followed)):
        minutes = max(1, round((at - datetime.now(UTC)).total_seconds() / 60))
        raise AppError(
            429,
            "too_soon",
            f"These competitors were just analysed. Try again in {minutes} minute"
            f"{'' if minutes == 1 else 's'}, or follow a different one.",
        )
    return await _queue(
        session, workspace_id=workspace_id, brand_id=brand.id, user_id=user_id, followed=followed
    )


async def start_due_analyses(now: datetime | None = None) -> int:
    """The weekly check: analyse again every brand whose last analysis is AUTO_EVERY old
    (or that has followed competitors and was never analysed). Returns how many started."""
    now = now or datetime.now(UTC)
    started = 0
    async with get_sessionmaker()() as s:
        brands = (
            await s.execute(
                select(Competitor.workspace_id, Competitor.brand_id)
                .join(
                    SocialAccount,
                    (SocialAccount.workspace_id == Competitor.workspace_id)
                    & (SocialAccount.platform == "instagram"),
                )
                .where(Competitor.status == "tracked", Competitor.username.is_not(None))
                .group_by(Competitor.workspace_id, Competitor.brand_id)
            )
        ).all()
        for ws, brand_id in brands:
            await s.commit()  # ends the last brand's transaction, and its lock
            await lock_brand(s, brand_id, INTENT)
            run = await latest_run(s, ws, brand_id, INTENT)
            if run and run.status in ACTIVE_RUN:
                continue
            last = await s.scalar(
                select(func.max(WorkflowRun.created_at)).where(
                    WorkflowRun.brand_id == brand_id,
                    WorkflowRun.intent == INTENT,
                    WorkflowRun.status == "completed",
                )
            )
            if last and last > now - AUTO_EVERY + AUTO_SLACK:
                continue
            if run and run.status == "failed" and run.created_at > now - timedelta(days=1):
                continue  # failed today: wait for tomorrow, don't retry every day in a loop
            try:
                await _queue(
                    s,
                    workspace_id=ws,
                    brand_id=brand_id,
                    user_id=None,
                    followed=await _followed(s, brand_id),
                    auto=True,
                )
                started += 1
            except Exception:
                log.exception("weekly competitor check failed to start for %s", brand_id)
    return started


def thumb_link(key: str | None) -> str | None:
    m = _THUMB.match(key or "")
    return signed_url(f"{API}/media/competitor-posts/{m[1]}/{m[2]}") if m else None


def _stats(raw: dict[str, Any]) -> AccountStats:
    s = dict(raw or {})
    s["top"] = [
        {
            **p,
            "caption": " ".join(str(p.get("caption") or "").split())[:EXCERPT],
            "image_url": thumb_link(p.get("thumb")),
        }
        for p in s.get("top") or []
    ]
    try:
        return AccountStats.model_validate(s)
    except ValidationError:
        return AccountStats()


def _points(raw: Any) -> list[Point]:
    return [Point.model_validate(p) for p in raw or [] if isinstance(p, dict)]


def _moves(raw: Any) -> list[Move]:
    out = []
    for m in raw or []:
        try:
            out.append(Move.model_validate(m))
        except ValidationError:
            continue
    return out


def _ready(raw: dict[str, Any] | None) -> ReadyPost | None:
    if not raw:
        return None
    try:
        return ReadyPost.model_validate(raw)
    except ValidationError:
        return None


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
        rank=i.rank or 0,
        draft=_ready(i.draft),
        content_id=i.content_id,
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
    followed_names = {c.username for c in followed}
    ideas = (
        await session.scalars(
            select(ContentIdea)
            .where(
                ContentIdea.workspace_id == workspace_id,
                ContentIdea.brand_id == brand_id,
                ContentIdea.status != "dismissed",
            )
            .order_by(ContentIdea.status, ContentIdea.created_at.desc(), ContentIdea.rank)
        )
    ).all()
    done = (
        run
        if run and run.status == "completed"
        else await _last_done(session, workspace_id, brand_id)
    )
    stale = _stale(done, followed)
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
        moves=[
            m
            for m in _moves(own.insights.get("moves") if own else None)
            if m.username in followed_names
        ],
        search_suggestions=str((own.insights.get("search_html") if own else None) or ""),
        ideas=[read_idea(i) for i in ideas],
        auto_every_days=AUTO_EVERY.days,
    )


async def _idea(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID, idea_id: uuid.UUID
) -> ContentIdea:
    i = await session.get(ContentIdea, idea_id, with_for_update=True)
    if i is None or i.workspace_id != workspace_id or i.brand_id != brand_id:
        raise AppError(404, "not_found", "Idea not found")
    return i


async def set_idea_status(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    idea_id: uuid.UUID,
    status: str,
) -> ContentIdea:
    i = await _idea(session, workspace_id, brand_id, idea_id)
    i.status = status
    await session.commit()
    await session.refresh(i)
    return i


async def use_idea(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    idea_id: uuid.UUID,
    user_id: uuid.UUID,
) -> uuid.UUID:
    """Someone picked a ready-made post: now it becomes a real draft in Content (with its
    image being made), ready to send for approval. Picking it twice gives the same post."""
    i = await _idea(session, workspace_id, brand_id, idea_id)
    if i.content_id:
        done = await session.get(ContentAsset, i.content_id)
        if done is not None and done.deleted_at is None:
            return done.id
    ready = _ready(i.draft)
    if ready is None or not i.draft:
        raise AppError(
            409, "no_draft", "This idea has no ready-made post. Use Create post to write one."
        )
    g = await latest_guidelines(session, workspace_id, brand_id)
    request = dict(i.draft.get("request") or {})
    fmt, platform = str(request.get("format") or i.format), "instagram"
    payload: DraftPayload = ready.payload
    report = validate_draft(
        payload,
        fmt=fmt,
        platform=platform,
        rules=BrandRules(g.words_to_avoid, g.claims_to_avoid, g.hashtag_policy),
        originals=await originals(session, workspace_id, brand_id),
    )
    body = payload.model_dump(mode="json")
    # The hook's first line, else the idea's title (a hook of only spaces has no line).
    first = next((ln.strip() for ln in (payload.hook or "").splitlines() if ln.strip()), "")
    title = (first or i.title.strip() or "Ready-made post")[:120]
    asset = ContentAsset(
        workspace_id=workspace_id,
        brand_id=brand_id,
        run_id=i.run_id,
        title=title,
        format=fmt,
        platform=platform,
        status="draft",
        brief={**request, "idea_id": str(i.id), "image_pending": True},
        current=body,
        validation=report.model_dump(mode="json"),
        sources=[],
        created_by=user_id,
    )
    session.add(asset)
    await session.flush()
    session.add(
        ContentVersion(
            workspace_id=workspace_id,
            content_id=asset.id,
            version=1,
            payload=body,
            validation=report.model_dump(mode="json"),
            sources=[],
            assumptions=list(i.draft.get("assumptions") or [])[:20],
            edited_by_user=False,
            author="competitor_insights",
            model=i.draft.get("model"),
            prompt_version="content_creation/v1",
            guideline_version=g.version,
        )
    )
    session.add(
        ContentStatusHistory(
            workspace_id=workspace_id,
            content_id=asset.id,
            from_status=None,
            to_status="draft",
            actor_id=user_id,
            source="user",
            note="picked from the competitor insights",
        )
    )
    i.status, i.content_id = "used", asset.id
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="generate",
        entity="content",
        entity_id=asset.id,
        diff={"from_idea": str(i.id), "format": fmt},
    )
    await session.commit()
    try:
        pool = await jobs.get_pool()
        await pool.enqueue_job("illustrate_job", str(asset.id), _job_id=f"illustrate:{asset.id}")
    except Exception:  # the post is there; its image can be made from the editor
        asset.brief = {k: v for k, v in asset.brief.items() if k != "image_pending"}
        await session.commit()
    return asset.id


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
    """Delete competitor captions (and their pictures) older than POST_DAYS (daily job)."""
    from app.ai.agents.insight_tools import drop_thumbnails

    since = datetime.now(UTC) - timedelta(days=POST_DAYS)
    keys = (
        await session.scalars(
            select(CompetitorPost.thumb_key).where(
                CompetitorPost.created_at < since, CompetitorPost.thumb_key.is_not(None)
            )
        )
    ).all()
    res = await session.execute(delete(CompetitorPost).where(CompetitorPost.created_at < since))
    # A report keeps each top post's caption for the page; it's replaced by every analysis,
    # but when analyses stop (Instagram disconnected, nobody followed) it would stay.
    old = (
        await session.scalars(
            select(CompetitorReport).where(
                CompetitorReport.created_at < since, CompetitorReport.competitor_id.is_not(None)
            )
        )
    ).all()
    for r in old:
        top = (r.stats or {}).get("top") or []
        if any(p.get("caption") for p in top):
            r.stats = {**r.stats, "top": [{**p, "caption": ""} for p in top]}
    await session.commit()
    await drop_thumbnails([k for k in keys if k])
    await drop_orphan_thumbnails(session)
    return int(res.rowcount or 0)  # type: ignore[attr-defined]


async def drop_orphan_thumbnails(session: AsyncSession) -> int:
    """Delete stored competitor pictures no saved post points at: left by an analysis that
    failed after saving them, or by a deleted brand. Fresh ones (a run in progress) stay."""
    from app.ai.agents.insight_tools import THUMB_PREFIX, drop_thumbnails
    from app.core.storage import get_store

    try:
        files = await get_store().listing(THUMB_PREFIX)
    except Exception:  # storage down: try again tomorrow
        log.info("couldn't list competitor pictures")
        return 0
    used = set(
        (
            await session.scalars(
                select(CompetitorPost.thumb_key).where(CompetitorPost.thumb_key.is_not(None))
            )
        ).all()
    )
    cutoff = datetime.now(UTC) - ORPHAN_AFTER
    orphans = [k for k, at in files if k not in used and at < cutoff]
    await drop_thumbnails(orphans)
    return len(orphans)
