"""The publisher tick: every minute, post whatever is due.

Due items are locked with SELECT ... FOR UPDATE SKIP LOCKED, so two workers never
grab the same post. The content id is the idempotency key and `external_id` is
saved with the result, so a retry after a crash never posts twice.
"""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import ColumnElement, and_, exists, false, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.modules.auth.models import User
from app.modules.content.models import ContentAsset
from app.modules.content.service import POSTABLE, get_content, media_problem, set_status
from app.modules.integrations import instagram
from app.modules.integrations import service as integrations
from app.modules.integrations.models import SocialAccount
from app.modules.notifications.models import Notification
from app.modules.notifications.service import member_ids, notify
from app.modules.publishing.publisher import PublishError, get_publisher
from app.modules.workspaces.models import OWNER_ONLY, Workspace

log = logging.getLogger(__name__)

BATCH = 25
PLATFORM_NAME = {
    "instagram": "Instagram",
    "facebook": "Facebook",
    "linkedin": "LinkedIn",
    "youtube": "YouTube",
}


def checklist(item: ContentAsset) -> str | None:
    """Per-item pre-publish checks; returns the reason it can't go out, if any."""
    if (item.validation or {}).get("errors"):
        return "Validation errors must be fixed before publishing"
    if not (item.current or {}).get("body") and not (item.current or {}).get("hook"):
        return "The post is empty"
    return media_problem(item)


def _auto_clause() -> ColumnElement[bool]:
    """SQL: this due post goes out by itself through a connected account."""
    if not instagram.configured():
        return false()
    return and_(
        ContentAsset.platform == "instagram",
        exists().where(
            SocialAccount.workspace_id == ContentAsset.workspace_id,
            SocialAccount.platform == "instagram",
        ),
    )


async def publish_due(now: datetime | None = None) -> dict[str, int]:
    """Publish every scheduled item whose time has come. Returns counts for logging.

    Posts for a connected Instagram account are posted through Meta's API. In hand-off
    mode everything else gets a "time to post" reminder instead.
    """
    now = now or datetime.now(UTC)
    publisher = get_publisher()
    handoff = getattr(publisher, "handoff", False)
    done = failed = 0
    query = select(ContentAsset).where(
        ContentAsset.status == "scheduled",
        ContentAsset.scheduled_at <= now,
        ContentAsset.deleted_at.is_(None),
    )
    if handoff:
        query = query.where(_auto_clause())
    # One post per transaction: each is saved (with the platform's id) as soon as it's out,
    # so a crash later in the batch can never post an earlier one a second time.
    for _ in range(BATCH):
        async with get_sessionmaker()() as s:
            item = await s.scalar(
                query.order_by(ContentAsset.scheduled_at).limit(1).with_for_update(skip_locked=True)
            )
            if item is None:
                break
            item.publish_attempts = (item.publish_attempts or 0) + 1
            account = await integrations.auto_publisher(s, item)
            name = "instagram" if account else publisher.name
            error = checklist(item)
            if error is None and not item.external_id:
                try:
                    res = (
                        await integrations.publish_with(account, item, s)
                        if account
                        else await publisher.publish(item, idempotency_key=str(item.id))
                    )
                    item.external_id, item.published_url = res.external_id, res.url
                except PublishError as exc:
                    error = str(exc) or "The platform refused the post"
                except Exception:
                    log.exception("publisher crashed on %s", item.id)
                    error = "The publisher failed unexpectedly"
            owners = await member_ids(s, item.workspace_id, OWNER_ONLY)
            if error is None:
                item.published_at = now
                item.publish_error = None
                set_status(s, item, "published", actor_id=None, source="publisher")
                where = f" on Instagram as @{account.username}" if account else ""
                notify(
                    s,
                    workspace_id=item.workspace_id,
                    user_ids=[item.created_by, *(owners if account else [])],
                    kind="published",
                    message=f"Published “{item.title}”{where}"
                    if account
                    else f"Published “{item.title}” ({name})",
                    link="/content?tab=published",
                )
                done += 1
            else:
                item.publish_error = error[:500]
                set_status(s, item, "failed", actor_id=None, source="publisher", note=error)
                notify(
                    s,
                    workspace_id=item.workspace_id,
                    user_ids=[item.created_by, *owners],
                    kind="publish_failed",
                    message=f"Publishing “{item.title}” failed: {error}",
                    link=f"/content?tab=scheduled&open={item.id}" if account else "/calendar",
                )
                failed += 1
            audit(
                s,
                actor_id=None,
                workspace_id=item.workspace_id,
                action="publish" if error is None else "publish_failed",
                entity="content",
                entity_id=item.id,
                diff={"external_id": item.external_id, "error": error, "publisher": name},
            )
            await s.commit()
    if done or failed:
        log.info("publisher tick", extra={"published": done, "failed": failed})
    if handoff:
        reminded = await remind_due(now)
        return {**reminded, "published": done, "failed": failed}
    return {"published": done, "failed": failed}


async def publish_now(
    session: AsyncSession, workspace_id: uuid.UUID, user: User, content_id: uuid.UUID
) -> ContentAsset:
    """Post an approved/scheduled post to the connected Instagram account right away.

    The row is locked first, like the publisher tick does, so "Post now" and a scheduled
    time arriving at the same moment never post it twice."""
    item = await get_content(session, workspace_id, content_id)
    locked = await session.scalar(
        select(ContentAsset)
        .where(ContentAsset.id == item.id)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    )
    if locked is None:
        raise AppError(
            409,
            "publishing",
            "This post is being posted or changed right now. Try again in a minute.",
        )
    item = locked
    if item.status == "published":
        return item  # already posted (by its scheduled time): never post again
    if item.status not in POSTABLE:
        raise AppError(409, "invalid_transition", f"Can't post content that is {item.status}")
    account = await integrations.auto_publisher(session, item)
    if not account:
        raise AppError(409, "not_connected", "Connect Instagram in Settings first")
    problem = checklist(item)
    if problem:
        raise AppError(422, "not_ready", problem)
    if not item.external_id:
        try:
            res = await integrations.publish_with(account, item, session)
        except PublishError as exc:
            if account.problem:
                await session.commit()  # keep the "reconnect Instagram" mark
            raise AppError(502, "publish_failed", str(exc) or "Instagram refused the post") from exc
        item.external_id, item.published_url = res.external_id, res.url
    before = item.status
    item.published_at = datetime.now(UTC)
    item.publish_error = None
    set_status(session, item, "published", actor_id=user.id, source="instagram")
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="publish",
        entity="content",
        entity_id=item.id,
        diff={
            "status": {"from": before, "to": "published"},
            "publisher": "instagram",
            "external_id": item.external_id,
        },
    )
    await session.commit()
    await session.refresh(item)
    return item


async def remind_due(now: datetime) -> dict[str, int]:
    """Hand-off mode: tell the owners, once, that a post's time has come. It stays
    scheduled until an owner shares it from their phone and taps "I posted it"."""
    reminded = 0
    async with get_sessionmaker()() as s:
        due = (
            await s.scalars(
                select(ContentAsset)
                .where(
                    ContentAsset.status == "scheduled",
                    ContentAsset.scheduled_at <= now,
                    ContentAsset.deleted_at.is_(None),
                    ContentAsset.publish_attempts == 0,
                    ~_auto_clause(),
                )
                .order_by(ContentAsset.scheduled_at)
                .limit(BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        for item in due:
            item.publish_attempts = 1  # the reminder went out; a new time resets it
            owners = await member_ids(s, item.workspace_id, OWNER_ONLY)
            where = PLATFORM_NAME.get(item.platform, item.platform.title())
            notify(
                s,
                workspace_id=item.workspace_id,
                user_ids=owners,  # only owners post to the brand's accounts
                kind="post_due",
                message=f"Time to post “{item.title}” on {where}: open it on your phone "
                f"and tap Post to {where}",
                link=f"/content?tab=scheduled&open={item.id}",
            )
            audit(
                s,
                actor_id=None,
                workspace_id=item.workspace_id,
                action="post_due",
                entity="content",
                entity_id=item.id,
                diff={"publisher": "handoff"},
            )
            reminded += 1
        await s.commit()
    if reminded:
        log.info("hand-off reminders", extra={"reminded": reminded})
    return {"published": 0, "failed": 0, "reminded": reminded}


def _clock(at: datetime) -> str:
    """10:00 AM style, without platform-specific strftime flags."""
    return f"{at.hour % 12 or 12}:{at.minute:02d} {'AM' if at.hour < 12 else 'PM'}"


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def posts_today_message(items: list[ContentAsset], tz: ZoneInfo) -> str:
    n = len(items)
    shown = [
        f"“{i.title}” at {_clock(i.scheduled_at.astimezone(tz))}"
        f" on {PLATFORM_NAME.get(i.platform, i.platform.title())}"
        for i in items[:3]
        if i.scheduled_at
    ]
    more = f" and {n - 3} more" if n > 3 else ""
    return f"You have {n} post{'s' if n != 1 else ''} to share today: {', '.join(shown)}{more}"


async def remind_today(now: datetime | None = None) -> int:
    """Once a day, from MORNING_REMINDER_HOUR in each workspace's time zone: tell the
    workspace owners which posts are due today. Returns how many people were told.
    Works in both publish modes."""
    now = now or datetime.now(UTC)
    hour = get_settings().morning_reminder_hour
    told = 0
    async with get_sessionmaker()() as s:
        # Only workspaces with something scheduled around today (any time zone).
        ws_ids = (
            await s.scalars(
                select(ContentAsset.workspace_id)
                .where(
                    ContentAsset.status == "scheduled",
                    ContentAsset.deleted_at.is_(None),
                    ContentAsset.scheduled_at >= now - timedelta(days=1),
                    ContentAsset.scheduled_at < now + timedelta(days=2),
                )
                .distinct()
            )
        ).all()
        for ws in (await s.scalars(select(Workspace).where(Workspace.id.in_(ws_ids)))).all():
            tz = _zone(ws.timezone)
            local = now.astimezone(tz)
            if local.hour < hour:
                continue
            start = local.replace(hour=0, minute=0, second=0, microsecond=0)
            start_utc = start.astimezone(UTC)
            end_utc = (start + timedelta(days=1)).astimezone(UTC)
            items = (
                await s.scalars(
                    select(ContentAsset)
                    .where(
                        ContentAsset.workspace_id == ws.id,
                        ContentAsset.status == "scheduled",
                        ContentAsset.deleted_at.is_(None),
                        ContentAsset.scheduled_at >= start_utc,
                        ContentAsset.scheduled_at < end_utc,
                    )
                    .order_by(ContentAsset.scheduled_at)
                )
            ).all()
            if not items:
                continue
            owners = await member_ids(s, ws.id, OWNER_ONLY)
            # Only owners share posts, so only they get the day's list.
            per_person: dict[uuid.UUID, list[ContentAsset]] = {uid: list(items) for uid in owners}
            already = set(
                (
                    await s.scalars(
                        select(Notification.user_id).where(
                            Notification.workspace_id == ws.id,
                            Notification.kind == "posts_today",
                            Notification.created_at >= start_utc,
                        )
                    )
                ).all()
            )
            for uid, mine in per_person.items():
                if uid in already:
                    continue
                # Stamped with `now` (not the database clock): the once-a-day check
                # above compares against the workspace's local midnight.
                s.add(
                    Notification(
                        workspace_id=ws.id,
                        user_id=uid,
                        kind="posts_today",
                        message=posts_today_message(mine, tz)[:500],
                        link="/calendar",
                        created_at=now,
                    )
                )
                told += 1
        await s.commit()
    if told:
        log.info("posting-today reminders", extra={"people": told})
    return told
