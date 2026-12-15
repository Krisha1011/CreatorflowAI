"""Real numbers for the Overview, AI Analytics and Settings → Usage, from the workspace's
own posts, status history, campaigns and LLM calls. Days are counted in the workspace's
time zone."""

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any, cast
from zoneinfo import ZoneInfo

from sqlalchemy import Date, func, select, text
from sqlalchemy import cast as sql_cast
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.ai.images.creative import image_limit
from app.core.audit import audit
from app.core.config import get_settings
from app.modules.campaigns.models import Campaign
from app.modules.content.models import ContentAsset, ContentStatusHistory, ContentVersion, LLMCall
from app.modules.content.schemas import ContentRead
from app.modules.insights.schemas import (
    AiUsage,
    AnalyticsRead,
    ChannelActivity,
    DashboardRead,
    DayActivity,
    FormatActivity,
    Kpi,
    PlatformActivity,
    StatusCount,
    UsageRead,
)
from app.modules.workflows.models import WorkflowRun
from app.modules.workspaces.models import Workspace

CHANNELS = ("instagram", "linkedin", "facebook")  # what the app drafts and publishes for
IN_PROGRESS = ("draft", "in_review", "approved")
STATUS_ORDER = ("draft", "in_review", "approved", "scheduled", "published", "failed")


def change_pct(current: float, previous: float) -> float | None:
    """Period-over-period change; None when there's nothing to compare against."""
    if not previous:
        return None
    return round((current - previous) / previous * 100, 1)


async def _tz(session: AsyncSession, workspace_id: uuid.UUID) -> ZoneInfo:
    ws = await session.get(Workspace, workspace_id)
    return ZoneInfo(ws.timezone if ws else "UTC")


def _window(tz: ZoneInfo, days: int) -> tuple[datetime, datetime, datetime]:
    """(start of the previous period, start of this period, now): whole local days."""
    now = datetime.now(UTC)
    today = now.astimezone(tz).date()
    start_local = datetime.combine(today - timedelta(days=days - 1), datetime.min.time(), tz)
    start = start_local.astimezone(UTC)
    return start - timedelta(days=days), start, now


def _live(workspace_id: uuid.UUID) -> list[Any]:
    return [ContentAsset.workspace_id == workspace_id, ContentAsset.deleted_at.is_(None)]


async def _count(session: AsyncSession, *where: Any) -> int:
    return int(
        await session.scalar(select(func.count()).select_from(ContentAsset).where(*where)) or 0
    )


async def _created(session: AsyncSession, ws: uuid.UUID, a: datetime, b: datetime) -> int:
    return await _count(
        session, *_live(ws), ContentAsset.created_at >= a, ContentAsset.created_at < b
    )


async def _published(session: AsyncSession, ws: uuid.UUID, a: datetime, b: datetime) -> int:
    return await _count(
        session,
        *_live(ws),
        ContentAsset.published_at.is_not(None),
        ContentAsset.published_at >= a,
        ContentAsset.published_at < b,
    )


async def _channels(session: AsyncSession, ws: uuid.UUID) -> list[ChannelActivity]:
    rows = await session.execute(
        select(ContentAsset.platform, ContentAsset.status, func.count())
        .where(*_live(ws))
        .group_by(ContentAsset.platform, ContentAsset.status)
    )
    by: dict[str, dict[str, int]] = {}
    for platform, status, n in rows.all():
        by.setdefault(platform, {})[status] = int(n)
    out = []
    for platform in sorted(by, key=lambda p: (CHANNELS.index(p) if p in CHANNELS else 9, p)):
        counts = by[platform]
        out.append(
            ChannelActivity(
                platform=cast(Any, platform),
                in_progress=sum(counts.get(s, 0) for s in IN_PROGRESS),
                scheduled=counts.get("scheduled", 0),
                published=counts.get("published", 0),
            )
        )
    return out


async def dashboard(
    session: AsyncSession, workspace_id: uuid.UUID, days: int = 30
) -> DashboardRead:
    tz = await _tz(session, workspace_id)
    prev, start, now = _window(tz, days)
    created = await _created(session, workspace_id, start, now)
    created_before = await _created(session, workspace_id, prev, start)
    published = await _published(session, workspace_id, start, now)
    published_before = await _published(session, workspace_id, prev, start)
    scheduled_rows = (
        await session.execute(
            select(ContentAsset.platform, func.count())
            .where(*_live(workspace_id), ContentAsset.status == "scheduled")
            .group_by(ContentAsset.platform)
        )
    ).all()
    # Scheduled posts in time order. Ones whose time has passed come first: in hand-off
    # mode they stay scheduled until someone shares them and taps "I posted it".
    upcoming = (
        await session.scalars(
            select(ContentAsset)
            .where(
                *_live(workspace_id),
                ContentAsset.status == "scheduled",
                ContentAsset.scheduled_at.is_not(None),
            )
            .order_by(ContentAsset.scheduled_at)
            .limit(5)
        )
    ).all()
    active = int(
        await session.scalar(
            select(func.count())
            .select_from(Campaign)
            .where(
                Campaign.workspace_id == workspace_id,
                Campaign.status.in_(["planning", "active"]),
                Campaign.end_date >= now,
            )
        )
        or 0
    )
    need_review = int(
        await session.scalar(
            select(func.count(func.distinct(ContentAsset.campaign_id))).where(
                *_live(workspace_id),
                ContentAsset.campaign_id.is_not(None),
                ContentAsset.status == "in_review",
            )
        )
        or 0
    )
    return DashboardRead(
        period_days=days,
        content_created=created,
        content_created_change_pct=change_pct(created, created_before),
        published=published,
        published_change_pct=change_pct(published, published_before),
        scheduled=sum(int(n) for _, n in scheduled_rows),
        scheduled_channels=len(scheduled_rows),
        active_campaigns=active,
        campaigns_need_review=need_review,
        upcoming=[ContentRead.model_validate(a) for a in upcoming],
        channels=await _channels(session, workspace_id),
    )


async def _approvals(
    session: AsyncSession, ws: uuid.UUID, a: datetime, b: datetime
) -> tuple[int, float | None]:
    """Posts approved in [a, b), and the average hours from 'sent for review' to approval."""
    sent = aliased(ContentStatusHistory)
    approved = ContentStatusHistory
    sent_at = (
        select(func.max(sent.created_at))
        .where(
            sent.content_id == approved.content_id,
            sent.to_status == "in_review",
            sent.created_at <= approved.created_at,
        )
        .correlate(approved)
        .scalar_subquery()
    )
    where = [
        approved.workspace_id == ws,
        approved.to_status == "approved",
        approved.created_at >= a,
        approved.created_at < b,
    ]
    n = int(
        await session.scalar(select(func.count(func.distinct(approved.content_id))).where(*where))
        or 0
    )
    seconds = await session.scalar(
        select(func.avg(func.extract("epoch", approved.created_at - sent_at))).where(*where)
    )
    return n, (round(float(seconds) / 3600, 1) if seconds is not None else None)


async def _ai(session: AsyncSession, ws: uuid.UUID, a: datetime, b: datetime) -> AiUsage:
    """Text calls and images are counted and priced apart."""
    is_image = LLMCall.purpose == "image_generate"
    text = ~is_image
    calls, tokens, images, text_cost, image_cost = (
        await session.execute(
            select(
                func.count().filter(text),
                func.coalesce(func.sum(LLMCall.tokens_in + LLMCall.tokens_out).filter(text), 0),
                func.count().filter(is_image, LLMCall.status == "ok"),
                func.coalesce(func.sum(LLMCall.cost_usd).filter(text), 0),
                func.coalesce(func.sum(LLMCall.cost_usd).filter(is_image), 0),
            ).where(LLMCall.workspace_id == ws, LLMCall.created_at >= a, LLMCall.created_at < b)
        )
    ).one()
    runs = await session.scalar(
        select(func.count())
        .select_from(WorkflowRun)
        .where(
            WorkflowRun.workspace_id == ws, WorkflowRun.created_at >= a, WorkflowRun.created_at < b
        )
    )
    return AiUsage(
        llm_calls=int(calls),
        tokens=int(tokens),
        images=int(images),
        cost_usd=round(float(text_cost) + float(image_cost), 4),
        text_cost_usd=round(float(text_cost), 4),
        image_cost_usd=round(float(image_cost), 4),
        text_model=get_settings().gemini_model,
        image_model=get_settings().gemini_image_model,
        agent_runs=int(runs or 0),
    )


async def analytics(session: AsyncSession, workspace_id: uuid.UUID, days: int) -> AnalyticsRead:
    tz = await _tz(session, workspace_id)
    prev, start, now = _window(tz, days)
    created = await _created(session, workspace_id, start, now)
    created_before = await _created(session, workspace_id, prev, start)
    published = await _published(session, workspace_id, start, now)
    published_before = await _published(session, workspace_id, prev, start)
    approved, hours = await _approvals(session, workspace_id, start, now)
    approved_before, hours_before = await _approvals(session, workspace_id, prev, start)

    def local_day(col: Any) -> Any:
        return sql_cast(func.timezone(str(tz), col), Date)

    made: dict[date, int] = dict(
        (
            await session.execute(
                select(local_day(ContentAsset.created_at), func.count())
                .where(*_live(workspace_id), ContentAsset.created_at >= start)
                .group_by(text("1"))  # the local day above
            )
        ).all()
    )
    out: dict[date, int] = dict(
        (
            await session.execute(
                select(local_day(ContentAsset.published_at), func.count())
                .where(*_live(workspace_id), ContentAsset.published_at >= start)
                .group_by(text("1"))  # the local day above
            )
        ).all()
    )
    first: date = start.astimezone(tz).date()
    series = [
        DayActivity(date=d, created=int(made.get(d, 0)), published=int(out.get(d, 0)))
        for d in (first + timedelta(days=i) for i in range(days))
    ]

    async def grouped(col: Any) -> dict[str, tuple[int, int]]:
        rows = await session.execute(
            select(
                col,
                func.count().filter(ContentAsset.created_at >= start),
                func.count().filter(ContentAsset.published_at >= start),
            )
            .where(*_live(workspace_id))
            .group_by(col)
        )
        return {k: (int(c), int(p)) for k, c, p in rows.all() if c or p}

    formats = await grouped(ContentAsset.format)
    platforms = await grouped(ContentAsset.platform)
    pipeline = dict(
        (
            await session.execute(
                select(ContentAsset.status, func.count())
                .where(*_live(workspace_id))
                .group_by(ContentAsset.status)
            )
        ).all()
    )
    recent = (
        await session.scalars(
            select(ContentAsset)
            .where(*_live(workspace_id), ContentAsset.status == "published")
            .order_by(ContentAsset.published_at.desc())
            .limit(5)
        )
    ).all()
    return AnalyticsRead(
        period_days=days,
        kpis=[
            Kpi(
                key="created",
                label="Posts created",
                value=created,
                change_pct=change_pct(created, created_before),
            ),
            Kpi(
                key="approved",
                label="Posts approved",
                value=approved,
                change_pct=change_pct(approved, approved_before),
            ),
            Kpi(
                key="published",
                label="Posts published",
                value=published,
                change_pct=change_pct(published, published_before),
            ),
            Kpi(
                key="review_hours",
                label="Avg. time to approval",
                value=hours,
                change_pct=change_pct(hours, hours_before)
                if hours is not None and hours_before
                else None,
                unit="h",
            ),
        ],
        timeseries=series,
        by_format=[
            FormatActivity(format=f, created=c, published=p)
            for f, (c, p) in sorted(formats.items(), key=lambda kv: -kv[1][0])
        ],
        by_channel=[
            PlatformActivity(platform=cast(Any, p), created=c, published=pub)
            for p, (c, pub) in sorted(platforms.items(), key=lambda kv: -kv[1][0])
        ],
        pipeline=[StatusCount(status=s, count=int(pipeline.get(s, 0))) for s in STATUS_ORDER],
        ai=await _ai(session, workspace_id, start, now),
        recent_published=[ContentRead.model_validate(a) for a in recent],
    )


async def usage(session: AsyncSession, workspace_id: uuid.UUID) -> UsageRead:
    tz = await _tz(session, workspace_id)
    now = datetime.now(UTC)
    local = now.astimezone(tz)
    month_start = datetime(local.year, local.month, 1, tzinfo=tz).astimezone(UTC)
    ai = await _ai(session, workspace_id, month_start, now)
    generations = await session.scalar(
        select(func.count())
        .select_from(ContentVersion)
        .where(
            ContentVersion.workspace_id == workspace_id,
            ContentVersion.edited_by_user.is_(False),
            ContentVersion.created_at >= month_start,
        )
    )
    from app.modules.reels.service import reel_limit, reels_this_month

    ws = await session.get(Workspace, workspace_id)
    return UsageRead(
        period=local.strftime("%B %Y"),
        generations=int(generations or 0),
        llm_calls=ai.llm_calls,
        tokens=ai.tokens,
        cost_usd=ai.cost_usd or 0.0,
        budget_usd=get_settings().monthly_llm_budget_usd,
        images_generated=ai.images,
        image_limit=image_limit(ws),
        reels_made=await reels_this_month(session, workspace_id, ws.timezone if ws else "UTC"),
        reel_limit=reel_limit(ws),
    )


async def set_image_limit(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, limit: int
) -> UsageRead:
    """Owner: how many images the workspace may generate per month."""
    ws = await session.get(Workspace, workspace_id)
    assert ws is not None
    ws.settings_json = {**(ws.settings_json or {}), "monthly_image_limit": limit}
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="update",
        entity="workspace",
        entity_id=workspace_id,
        diff={"monthly_image_limit": limit},
    )
    await session.commit()
    return await usage(session, workspace_id)
