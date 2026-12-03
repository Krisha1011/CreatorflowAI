"""Phone notifications: who has turned them on, and sending new bell items to them."""

import asyncio
import logging
import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_sessionmaker
from app.modules.notifications import webpush
from app.modules.notifications.models import Notification, PushSubscription

log = logging.getLogger(__name__)

# Bell items that also buzz the phone, with the notification's title.
PUSH_TITLES = {
    "post_due": "Time to post",
    "posts_today": "Posting today",
    "review_needed": "Needs your review",
    "publish_failed": "Publishing failed",
}
URGENT = {"post_due", "publish_failed"}
# Older bell items are never pushed (e.g. ones made while the worker was off for a day).
FRESH = timedelta(minutes=30)
BATCH = 200


async def subscribe(
    session: AsyncSession,
    user_id: uuid.UUID,
    *,
    endpoint: str,
    p256dh: str,
    auth: str,
    user_agent: str | None,
) -> None:
    """Save this browser for this person (a shared device moves to whoever signed in)."""
    stmt = insert(PushSubscription).values(
        id=uuid.uuid4(),
        user_id=user_id,
        endpoint=endpoint,
        p256dh=p256dh,
        auth=auth,
        user_agent=(user_agent or "")[:300] or None,
    )
    await session.execute(
        stmt.on_conflict_do_update(
            index_elements=[PushSubscription.endpoint],
            set_={
                "user_id": stmt.excluded.user_id,
                "p256dh": stmt.excluded.p256dh,
                "auth": stmt.excluded.auth,
                "user_agent": stmt.excluded.user_agent,
                "updated_at": datetime.now(UTC),
            },
        )
    )
    await session.commit()


async def unsubscribe(session: AsyncSession, user_id: uuid.UUID, endpoint: str) -> None:
    await session.execute(
        delete(PushSubscription).where(
            PushSubscription.user_id == user_id, PushSubscription.endpoint == endpoint
        )
    )
    await session.commit()


async def device_count(session: AsyncSession, user_id: uuid.UUID) -> int:
    rows = await session.scalars(
        select(PushSubscription.id).where(PushSubscription.user_id == user_id)
    )
    return len(rows.all())


async def _deliver(
    client: httpx.AsyncClient,
    subs: list[PushSubscription],
    message: dict[str, str],
    urgency: str,
) -> tuple[int, list[uuid.UUID]]:
    """Send to every device; returns (delivered, ids of subscriptions that are gone)."""
    statuses = await asyncio.gather(
        *(
            webpush.send(
                client,
                endpoint=sub.endpoint,
                p256dh=sub.p256dh,
                auth=sub.auth,
                message=message,
                urgency=urgency,
            )
            for sub in subs
        )
    )
    gone = [sub.id for sub, st in zip(subs, statuses, strict=True) if st in (404, 410)]
    for sub, st in zip(subs, statuses, strict=True):
        if st not in (200, 201, 202, 404, 410):
            log.warning("push failed", extra={"status": st, "subscription": str(sub.id)})
    return sum(1 for st in statuses if 200 <= st < 300), gone


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=10)


async def send_test(
    session: AsyncSession, user_id: uuid.UUID, client: httpx.AsyncClient | None = None
) -> int:
    """Settings → Send a test: one notification to every device of this person."""
    subs = list(
        (
            await session.scalars(
                select(PushSubscription).where(PushSubscription.user_id == user_id)
            )
        ).all()
    )
    if not subs or not webpush.configured():
        return 0
    message = {
        "title": "CreatorFlow",
        "body": "Phone notifications are on. You'll get your posting reminders here.",
        "url": "/settings",
        "tag": "test",
    }
    async with client or _client() as c:
        sent, gone = await _deliver(c, subs, message, "normal")
    if gone:
        await session.execute(delete(PushSubscription).where(PushSubscription.id.in_(gone)))
        await session.commit()
    return sent


async def push_pending(now: datetime | None = None, client: httpx.AsyncClient | None = None) -> int:
    """Worker, every minute: send new bell items (of the kinds above) to people's phones.

    Each item is marked as pushed before sending, so a crash never sends it twice
    (a lost notification is better than a repeated one: the bell still has it)."""
    if not webpush.configured():
        return 0
    now = now or datetime.now(UTC)
    async with get_sessionmaker()() as s:
        items = list(
            (
                await s.scalars(
                    select(Notification)
                    .where(
                        Notification.pushed_at.is_(None),
                        Notification.kind.in_(list(PUSH_TITLES)),
                        Notification.created_at >= now - FRESH,
                    )
                    .order_by(Notification.created_at)
                    .limit(BATCH)
                    .with_for_update(skip_locked=True)
                )
            ).all()
        )
        if not items:
            return 0
        for n in items:
            n.pushed_at = now
        subs_by_user: dict[uuid.UUID, list[PushSubscription]] = defaultdict(list)
        for sub in (
            await s.scalars(
                select(PushSubscription).where(
                    PushSubscription.user_id.in_({n.user_id for n in items})
                )
            )
        ).all():
            subs_by_user[sub.user_id].append(sub)
        jobs = [
            (
                subs_by_user[n.user_id],
                {
                    "title": PUSH_TITLES[n.kind],
                    "body": n.message,
                    "url": n.link or "/",
                    "tag": f"{n.kind}:{n.link or n.id}",
                },
                "high" if n.kind in URGENT else "normal",
            )
            for n in items
            if subs_by_user.get(n.user_id)
        ]
        await s.commit()

    sent, gone = 0, []
    if jobs:
        async with client or _client() as c:
            for subs, message, urgency in jobs:
                ok, dead = await _deliver(c, subs, message, urgency)
                sent += ok
                gone += dead
    if gone:
        async with get_sessionmaker()() as s:
            await s.execute(delete(PushSubscription).where(PushSubscription.id.in_(gone)))
            await s.commit()
    if sent:
        log.info("phone notifications sent", extra={"sent": sent})
    return sent
