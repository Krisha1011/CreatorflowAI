"""Competitor insights: start an analysis (by the owner, or by itself every week), read the
results, and act on post ideas (use a ready-made post, dismiss an idea). The analysis itself
is the competitor_insights agent (ai/agents/insights.py)."""

import asyncio
import logging
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.guardrails.originality import Originals
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.ratelimit import get_limiter
from app.core.signing import signed_url
from app.core.storage import get_store
from app.modules.brands.service import get_brand, latest_guidelines
from app.modules.competitors.insights import STILL_FORMATS
from app.modules.competitors.models import (
    Competitor,
    CompetitorPost,
    CompetitorReport,
    ContentIdea,
)
from app.modules.competitors.pictures import drop_orphan_pictures, picture_link
from app.modules.competitors.schemas import (
    AccountStats,
    CompetitorInsight,
    DiscoveryRun,
    Evidence,
    Gap,
    GapExample,
    IdeaLook,
    IdeaRead,
    InsightsRead,
    Move,
    OwnInsight,
    Point,
    PostNote,
    Rewrite,
    VsYou,
)
from app.modules.competitors.service import ACTIVE_RUN, latest_run, lock_brand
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
RECENT_EXCERPT = 300  # and under one of their newest posts ("What they wrote")
_HASHTAG = re.compile(r"#\w+")
POST_DAYS = 30  # competitor captions are kept (and checked against) this long
ORPHAN_AFTER = timedelta(hours=6)  # a stored picture no post uses, older than this, goes
API = "/api/v1"
_THUMB = re.compile(r"^competitors/([0-9a-f-]{36})/([A-Za-z0-9_-]{1,40})\.jpg$")
PAIR_LIMIT = 30  # pairs picked on the Compare page and read by the model, per workspace an hour
MAX_PAIRS = 40  # pairs kept on a competitor's report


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


def _post(p: dict[str, Any], excerpt: int) -> dict[str, Any]:
    """A stored post for the page: its words without the hashtags (listed apart), cut to
    an excerpt, and our copy of its picture."""
    caption = str(p.get("caption") or "")
    tags = list(dict.fromkeys(_HASHTAG.findall(caption)))[:8]
    return {
        **p,
        "caption": " ".join(_HASHTAG.sub(" ", caption).split())[:excerpt],
        "hashtags": tags,
        "image_url": thumb_link(p.get("thumb")),
    }


def _stats(raw: dict[str, Any]) -> AccountStats:
    s = dict(raw or {})
    s["top"] = [_post(p, EXCERPT) for p in s.get("top") or []]
    s["recent"] = [_post(p, RECENT_EXCERPT) for p in s.get("recent") or []]
    try:
        return AccountStats.model_validate(s)
    except ValidationError:
        return AccountStats()


def _points(raw: Any) -> list[Point]:
    return [Point.model_validate(p) for p in raw or [] if isinstance(p, dict)]


def _vs_you(raw: Any) -> VsYou | None:
    try:
        return VsYou.model_validate(raw) if isinstance(raw, dict) else None
    except ValidationError:
        return None


def _each(model: Any, raw: Any) -> list[Any]:
    """The items of a stored list that still read as `model`; the rest are skipped."""
    out = []
    for x in raw if isinstance(raw, list) else []:
        try:
            out.append(model.model_validate(x))
        except ValidationError:
            continue
    return out


def _gaps(raw: Any, pictures: dict[tuple[str, int], str | None]) -> list[Gap]:
    """The gaps, each example with the picture we kept of that post (if any)."""
    out: list[Gap] = []
    for g in raw or []:
        if not isinstance(g, dict):
            continue
        ex = g.get("example") if isinstance(g.get("example"), dict) else None
        example = None
        if ex and ex.get("username") and ex.get("permalink"):
            example = GapExample(
                username=str(ex["username"]),
                permalink=str(ex["permalink"]),
                image_url=thumb_link(pictures.get((str(ex["username"]), int(ex.get("n") or 0)))),
            )
        try:
            out.append(Gap(text=g.get("text"), usernames=g.get("usernames") or [], example=example))
        except ValidationError:
            continue
    return out


def _moves(raw: Any) -> list[Move]:
    out = []
    for m in raw or []:
        try:
            out.append(Move.model_validate(m))
        except ValidationError:
            continue
    return out


def read_idea(i: ContentIdea) -> IdeaRead:
    return IdeaRead(
        id=i.id,
        title=i.title,
        format=i.format,
        hook=i.hook,
        brief=i.brief,
        why=i.why,
        fits_brand=i.fits_brand or "",
        shots=[str(x) for x in i.shots or []],
        caption=i.caption or "",
        hashtags=[str(x) for x in i.hashtags or []],
        evidence=[Evidence.model_validate(e) for e in i.evidence or []],
        product_id=i.product_id,
        product_name=i.product_name,
        status=i.status,
        created_at=i.created_at,
        rank=i.rank or 0,
        content_id=i.content_id,
        look=_look(i.look),
        picture_url=signed_url(f"{API}/media/ideas/{i.id}") if i.picture_key else None,
    )


def _look(raw: Any) -> IdeaLook | None:
    if not raw:
        return None
    try:
        return IdeaLook.model_validate(raw)
    except ValidationError:
        return None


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
            picture_url=picture_link(c),
            stats=_stats(r.stats),
            themes=_points(r.insights.get("themes")),
            hooks=_points(r.insights.get("hooks")),
            offers=_points(r.insights.get("offers")),
            tone=str(r.insights.get("tone") or ""),
            visual_style=str(r.insights.get("visual_style") or ""),
            vs_you=_vs_you(r.insights.get("vs_you")),
            notes=_each(PostNote, r.insights.get("notes")),
            rewrites=_each(Rewrite, r.insights.get("rewrites")),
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
        gaps=_gaps(
            own.insights.get("gaps") if own else None,
            {
                (r.username, int(p.get("n") or 0)): p.get("thumb")
                for r in reports
                for p in (r.stats or {}).get("top") or []
            },
        ),
        moves=[
            m
            for m in _moves(own.insights.get("moves") if own else None)
            if m.username in followed_names
        ],
        search_suggestions=str((own.insights.get("search_html") if own else None) or ""),
        ideas=[read_idea(i) for i in ideas],
        auto_every_days=AUTO_EVERY.days,
    )


def _find_post(stats: dict[str, Any] | None, n: int) -> dict[str, Any] | None:
    s = stats or {}
    return next(
        (p for p in [*(s.get("top") or []), *(s.get("recent") or [])] if p.get("n") == n), None
    )


async def compare_pair(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    competitor_id: uuid.UUID,
    their_post: int,
    your_post: int,
) -> VsYou:
    """One of their photos or carousels next to one of ours, picked on the Compare page,
    read with the same words as the pair the analysis matched. Saved on their report, so the
    same pair again is free; a new analysis starts afresh (post numbers change)."""
    from app.ai.agents import insights as agent
    from app.ai.llm.provider import LLMError

    await get_brand(session, workspace_id, brand_id)  # 404 for another workspace's brand
    rival = await session.get(Competitor, competitor_id)
    if rival is None or rival.workspace_id != workspace_id or rival.brand_id != brand_id:
        raise AppError(404, "not_found", "Competitor not found")
    reports = (
        await session.scalars(
            select(CompetitorReport).where(
                CompetitorReport.workspace_id == workspace_id,
                CompetitorReport.brand_id == brand_id,
                or_(
                    CompetitorReport.competitor_id == competitor_id,
                    CompetitorReport.competitor_id.is_(None),
                ),
            )
        )
    ).all()
    theirs = next((r for r in reports if r.competitor_id == competitor_id), None)
    own = next((r for r in reports if r.competitor_id is None), None)
    t = _find_post(theirs.stats if theirs else None, their_post)
    m = _find_post(own.stats if own else None, your_post)
    if theirs is None or t is None or m is None:
        raise AppError(404, "not_found", "Post not found. Update the analysis and try again.")
    if t.get("format") not in STILL_FORMATS or m.get("format") not in STILL_FORMATS:
        raise AppError(422, "not_a_picture", "Only photos and carousels can be compared.")

    # The pair the analysis matched, or one compared before: no new model call.
    vs = theirs.insights.get("vs_you") or {}
    if vs.get("their_post") == their_post and vs.get("your_post") == your_post:
        if (matched := _vs_you(vs)) is not None and matched.difference:
            return matched
    key = f"{their_post}:{your_post}"
    if (saved := _vs_you((theirs.insights.get("pairs") or {}).get(key))) is not None:
        return saved

    no_picture = AppError(
        422,
        "no_picture",
        "We didn't keep both pictures, so we can't compare these two. Try another pair.",
    )
    if not t.get("thumb") or not m.get("thumb"):
        raise no_picture
    if not await get_limiter().hit(f"compare_pair:{workspace_id}", PAIR_LIMIT, 3600):
        raise AppError(
            429, "rate_limited", "That's a lot of comparisons for one hour. Try again later."
        )
    store = get_store()
    try:
        their_jpeg, your_jpeg = await asyncio.gather(store.get(t["thumb"]), store.get(m["thumb"]))
    except Exception as exc:  # deleted after 30 days, or storage trouble
        raise no_picture from exc
    g = await latest_guidelines(session, workspace_id, brand_id)
    report_id = theirs.id
    await session.commit()  # no transaction held open while the model looks

    try:
        out = await agent.compare_pair(
            workspace_id=workspace_id,
            rival={"username": str(rival.username or ""), "name": rival.name or ""},
            their_post=their_post,
            your_post=your_post,
            their_jpeg=their_jpeg,
            your_jpeg=your_jpeg,
            your_caption=str(m.get("caption") or ""),
            brand_voice=agent.voice_rules(g),
            avoid=list(g.words_to_avoid),
        )
    except LLMError as exc:
        raise AppError(
            503, "llm_unavailable", "The AI couldn't compare these two right now. Try again."
        ) from exc

    # Saved on their report (unless a new analysis replaced it meanwhile); the newest few only.
    r = await session.get(CompetitorReport, report_id, with_for_update=True, populate_existing=True)
    if r is not None:
        pairs = {k: v for k, v in (r.insights.get("pairs") or {}).items() if k != key}
        pairs[key] = out
        r.insights = {**r.insights, "pairs": dict(list(pairs.items())[-MAX_PAIRS:])}
        await session.commit()
    return VsYou.model_validate(out)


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
        stats = dict(r.stats or {})
        for part in ("top", "recent"):
            posts = stats.get(part) or []
            if any(p.get("caption") for p in posts):
                stats[part] = [{**p, "caption": ""} for p in posts]
        if stats != (r.stats or {}):
            r.stats = stats
    await session.commit()
    await drop_thumbnails([k for k in keys if k])
    await drop_orphan_thumbnails(session)
    await drop_orphan_pictures(session)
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
    # Our own best posts' pictures are only in our report (there's no CompetitorPost row).
    for stats in (await session.scalars(select(CompetitorReport.stats))).all():
        for part in ("top", "recent"):
            used.update(p["thumb"] for p in (stats or {}).get(part) or [] if p.get("thumb"))
    cutoff = datetime.now(UTC) - ORPHAN_AFTER
    orphans = [k for k, at in files if k not in used and at < cutoff]
    await drop_thumbnails(orphans)
    return len(orphans)
