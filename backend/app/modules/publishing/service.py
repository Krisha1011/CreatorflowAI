"""The publisher tick: every minute, post whatever is due.

Due items are locked with SELECT ... FOR UPDATE SKIP LOCKED, so two workers never
grab the same post. The content id is the idempotency key and `external_id` is
saved with the result, so a retry after a crash never posts twice.
"""

import logging
from datetime import UTC, datetime

from sqlalchemy import select

from app.core.audit import audit
from app.core.db import get_sessionmaker
from app.modules.content.models import ContentAsset
from app.modules.content.service import media_problem, set_status
from app.modules.notifications.service import member_ids, notify
from app.modules.publishing.publisher import PublishError, get_publisher
from app.modules.workspaces.models import OWNER_ONLY

log = logging.getLogger(__name__)

BATCH = 25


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
