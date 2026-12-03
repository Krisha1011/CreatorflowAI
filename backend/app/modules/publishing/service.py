"""The publisher tick: every minute, post whatever is due.

Due items are locked with SELECT ... FOR UPDATE SKIP LOCKED, so two workers never
grab the same post. The content id is the idempotency key and `external_id` is
saved with the result, so a retry after a crash never posts twice.
"""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select

from app.core.audit import audit
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.modules.content.models import ContentAsset
from app.modules.content.service import media_problem, set_status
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


async def publish_due(now: datetime | None = None) -> dict[str, int]:
    """Publish every scheduled item whose time has come. Returns counts for logging."""
    now = now or datetime.now(UTC)
    publisher = get_publisher()
    if getattr(publisher, "handoff", False):
        return await remind_due(now)
    done = failed = 0
    async with get_sessionmaker()() as s:
        due = (
            await s.scalars(
                select(ContentAsset)
                .where(
                    ContentAsset.status == "scheduled",
                    ContentAsset.scheduled_at <= now,
                    ContentAsset.deleted_at.is_(None),
                )
                .order_by(ContentAsset.scheduled_at)
                .limit(BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        for item in due:
            item.publish_attempts = (item.publish_attempts or 0) + 1
            error = checklist(item)
            if error is None and not item.external_id:
                try:
                    res = await publisher.publish(item, idempotency_key=str(item.id))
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
                notify(
                    s,
                    workspace_id=item.workspace_id,
                    user_ids=[item.created_by],
                    kind="published",
                    message=f"Published “{item.title}” ({publisher.name})",
                    link="/content?tab=approved",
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
                    link="/calendar",
                )
                failed += 1
            audit(
                s,
                actor_id=None,
                workspace_id=item.workspace_id,
                action="publish" if error is None else "publish_failed",
                entity="content",
                entity_id=item.id,
                diff={"external_id": item.external_id, "error": error, "publisher": publisher.name},
            )
        await s.commit()
    if done or failed:
        log.info("publisher tick", extra={"published": done, "failed": failed})
    return {"published": done, "failed": failed}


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
                link=f"/content?tab=approved&open={item.id}",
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
