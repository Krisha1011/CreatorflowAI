"""Content business rules: generation requests, editing (new versions), status machine.

    draft --submit--> in_review --approve--> approved --schedule--> scheduled --publisher--> published
      ^                   |                     ^                      |
      +--request-changes--+                     +------unschedule------+
    publisher fails --> failed --retry--> scheduled

Editing an approved/scheduled item sends it back to in_review. Anything else: 409.
Every change is written to content_status_history and audit_logs.
"""

import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.guardrails.content_checks import BrandRules, validate_draft
from app.core.audit import audit
from app.core.errors import AppError
from app.core.storage import get_store
from app.modules.auth.models import User
from app.modules.brands.service import latest_guidelines
from app.modules.competitors import insight_service
from app.modules.competitors.models import ContentIdea
from app.modules.content.models import ContentAsset, ContentStatusHistory, ContentVersion
from app.modules.content.schemas import (
    ContentPatch,
    GenerateIn,
)
from app.modules.notifications import service as notifications
from app.modules.workflows.models import WorkflowRun
from app.modules.workspaces.models import CAN_EDIT, CAN_REVIEW, Role

log = logging.getLogger(__name__)
NOT_FOUND = AppError(404, "not_found", "Content not found")
# Image-first platforms: a post can't be scheduled there without its image(s).
NEEDS_IMAGE = {"instagram": "Instagram", "facebook": "Facebook"}
MAX_SLIDES = 10


def media_problem(asset: ContentAsset) -> str | None:
    """Why the post's images (or a reel's video) aren't ready for publishing, if they aren't."""
    if asset.format == "reel":
        if not asset.reel:
            return "This reel has no video yet. Open it in the Reel editor and press Create reel."
        return None
    name = NEEDS_IMAGE.get(asset.platform)
    if not name:
        return None
    images = asset.images or []
    if not images:
        return f"{name} posts need an image before they can be scheduled. Use Regenerate image."
    slides = (asset.current or {}).get("slides") or []
    if slides and len(images) < min(len(slides), MAX_SLIDES):
        return "Every carousel slide needs its image before scheduling. Use Regenerate image."
    return None


TRANSITIONS: dict[str, tuple[set[str], str, frozenset[Role]]] = {
    "submit": ({"draft"}, "in_review", CAN_EDIT),
    "approve": ({"in_review"}, "approved", CAN_REVIEW),
    "request-changes": ({"in_review"}, "draft", CAN_REVIEW),
    "schedule": ({"approved"}, "scheduled", CAN_EDIT),
    "unschedule": ({"scheduled"}, "approved", CAN_EDIT),
    "retry": ({"failed"}, "scheduled", CAN_EDIT),
}


# Hand-off: a post shared from a phone can be marked posted from these statuses.
POSTABLE = {"approved", "scheduled", "failed"}


def set_status(
    session: AsyncSession,
    asset: ContentAsset,
    to: str,
    *,
    actor_id: uuid.UUID | None,
    source: str = "user",
    note: str | None = None,
) -> None:
    """The one place a content status changes: also writes the history row."""
    if asset.status == to:
        return
    session.add(
        ContentStatusHistory(
            workspace_id=asset.workspace_id,
            content_id=asset.id,
            from_status=asset.status,
            to_status=to,
            actor_id=actor_id,
            source=source,
            note=note,
        )
    )
    asset.status = to
    asset.updated_at = datetime.now(UTC)


async def request_generation(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, req: GenerateIn
) -> WorkflowRun:
    """A Studio brief is a single-post run of the agent workflow (Phase 5)."""
    from app.modules.workflows import service as workflows
    from app.modules.workflows.schemas import SinglePostRunIn

    return await workflows.create_run(
        session, workspace_id, user_id, SinglePostRunIn(**req.model_dump())
    )


async def list_content(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    statuses: list[str] | None,
    brand_id: uuid.UUID | None,
    campaign_id: uuid.UUID | None,
    limit: int,
) -> list[ContentAsset]:
    stmt = select(ContentAsset).where(
        ContentAsset.workspace_id == workspace_id, ContentAsset.deleted_at.is_(None)
    )
    if statuses:
        stmt = stmt.where(ContentAsset.status.in_(statuses))
    if brand_id:
        stmt = stmt.where(ContentAsset.brand_id == brand_id)
    if campaign_id:
        stmt = stmt.where(ContentAsset.campaign_id == campaign_id)
    stmt = stmt.order_by(ContentAsset.updated_at.desc(), ContentAsset.id.desc()).limit(limit)
    return list((await session.scalars(stmt)).all())


async def get_content(
    session: AsyncSession, workspace_id: uuid.UUID, content_id: uuid.UUID
) -> ContentAsset:
    asset = await session.scalar(
        select(ContentAsset).where(
            ContentAsset.id == content_id,
            ContentAsset.workspace_id == workspace_id,
            ContentAsset.deleted_at.is_(None),
        )
    )
    if not asset:
        raise NOT_FOUND
    return asset


async def versions(session: AsyncSession, asset: ContentAsset) -> list[ContentVersion]:
    rows = await session.scalars(
        select(ContentVersion)
        .where(ContentVersion.content_id == asset.id)
        .order_by(ContentVersion.version.desc())
    )
    return list(rows.all())


async def edit(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    content_id: uuid.UUID,
    data: ContentPatch,
    role: Role | None = None,
) -> ContentAsset:
    """Manual edit: a new version marked edited_by_user, re-validated."""
    asset = await get_content(session, workspace_id, content_id)
    if asset.status == "published":
        raise AppError(409, "invalid_transition", "Published content can't be edited")
    if role == Role.reviewer and asset.status != "in_review":
        # Reviewers review: they may polish wording while deciding, nothing else.
        raise AppError(403, "forbidden", "Reviewers can only edit a draft while it is in review")
    if data.title is not None:
        asset.title = data.title.strip()
    if data.payload is not None:
        payload = data.payload
        if asset.format != "carousel_outline":
            payload.slides = None
        g = await latest_guidelines(session, workspace_id, asset.brand_id)
        report = validate_draft(
            payload,
            fmt=asset.format,
            platform=asset.platform,
            rules=BrandRules(g.words_to_avoid, g.claims_to_avoid, g.hashtag_policy),
            originals=await insight_service.originals(session, workspace_id, asset.brand_id),
        )
        latest = await session.scalar(
            select(func.max(ContentVersion.version)).where(ContentVersion.content_id == asset.id)
        )
        asset.current = payload.model_dump(mode="json")
        asset.validation = report.model_dump(mode="json")
        session.add(
            ContentVersion(
                workspace_id=workspace_id,
                content_id=asset.id,
                version=(latest or 0) + 1,
                payload=asset.current,
                validation=asset.validation,
                sources=asset.sources,
                edited_by_user=True,
                author=user.name,
                author_id=user.id,
                guideline_version=g.version,
            )
        )
        if asset.status in ("approved", "scheduled"):
            # Edits after approval need a fresh review.
            set_status(session, asset, "in_review", actor_id=user.id, note="edited after approval")
    asset.updated_at = datetime.now(UTC)
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="edit",
        entity="content",
        entity_id=asset.id,
        diff={"payload_changed": data.payload is not None, "title": data.title},
    )
    await session.commit()
    await session.refresh(asset)
    return asset


async def request_revision(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    content_id: uuid.UUID,
    note: str | None,
) -> WorkflowRun:
    """Editor: let the AI rewrite a sent-back draft from the reviewer's comment."""
    from app.modules.workflows import service as workflows

    asset = await get_content(session, workspace_id, content_id)
    if asset.status != "draft":
        raise AppError(
            409,
            "invalid_transition",
            "Only drafts can be revised with AI. Request changes on it first.",
        )
    parts = [p.strip() for p in (asset.review_comment, note) if p and p.strip()]
    if not parts:
        raise AppError(
            422,
            "nothing_to_revise",
            "Say what should change: there is no reviewer comment on this draft",
            {"field": "note"},
        )
    feedback = parts[0] if len(parts) == 1 else f"{parts[0]}\nEditor's note: {parts[1]}"
    return await workflows.create_revision_run(session, workspace_id, user.id, asset, feedback)


async def transition(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    role: Role,
    content_id: uuid.UUID,
    action: str,
    comment: str | None,
) -> ContentAsset:
    if action not in TRANSITIONS:
        raise AppError(404, "not_found", "Unknown action")
    allowed_from, to, roles = TRANSITIONS[action]
    if role not in roles:
        raise AppError(
            403,
            "forbidden",
            "Only reviewers and owners can do this"
            if roles == CAN_REVIEW
            else "Only owners and editors can do this",
        )
    asset = await get_content(session, workspace_id, content_id)
    if asset.campaign_id and action in ("submit", "approve"):
        # Campaign posts are sent and approved together, as one package (campaigns.service).
        # A reviewer may still send ONE post back with its own comment (request-changes).
        raise AppError(
            409,
            "campaign_review",
            "This post is part of a campaign: send the whole campaign for review"
            if action == "submit"
            else "This post is part of a campaign: approve it with the campaign in Approvals",
        )
    if asset.campaign_id and action == "request-changes" and not (comment or "").strip():
        raise AppError(
            422, "comment_required", "Say what should change in this post for the editor"
        )
    if asset.status not in allowed_from:
        raise AppError(
            409,
            "invalid_transition",
            f"Can't {action.replace('-', ' ')} content that is {asset.status}",
        )
    if action in ("submit", "schedule") and asset.validation.get("errors"):
        raise AppError(
            409,
            "validation_failed",
            "Fix the validation errors before sending for review"
            if action == "submit"
            else "Fix the validation errors before scheduling",
        )
    now = datetime.now(UTC)
    if action == "schedule":
        # Publishing checklist: approved (status), validation passed (above), images, a slot.
        if problem := media_problem(asset):
            raise AppError(409, "image_missing", problem)
        if not asset.scheduled_at:
            raise AppError(409, "no_slot", "Pick a date on the calendar first")
        if asset.scheduled_at <= now:
            raise AppError(409, "in_past", "That time has passed. Pick a new slot first")
    if action == "schedule":
        asset.publish_attempts = 0  # hand-off: a new reminder for the new time
    if action == "retry":
        asset.publish_error = None
        if not asset.scheduled_at or asset.scheduled_at < now:
            asset.scheduled_at = now  # publish on the publisher's next tick
    before = asset.status
    # A reviewer's note is kept only while the draft is sent back for changes.
    asset.review_comment = (
        ((comment or "").strip() or None) if action == "request-changes" else None
    )
    if action == "request-changes" and (asset.brief or {}).get("ai_revision"):
        # A new request: the previous AI rewrite no longer answers it.
        asset.brief = {k: v for k, v in asset.brief.items() if k != "ai_revision"}
    set_status(session, asset, to, actor_id=user.id, note=asset.review_comment)
    if action == "request-changes" and asset.campaign_id:
        from app.modules.campaigns.models import Campaign

        camp = await session.get(Campaign, asset.campaign_id)
        if camp:
            notifications.notify(
                session,
                workspace_id=workspace_id,
                user_ids=[camp.submitted_by or camp.created_by],
                kind="campaign_review",
                message=f"Changes requested on \u201c{asset.title}\u201d in campaign "
                f"\u201c{camp.name}\u201d",
                link="/changes",
                skip=user.id,
            )
    if action == "submit":
        await notifications.notify_reviewers(
            session,
            workspace_id=workspace_id,
            message=f"“{asset.title}” needs review",
            link="/approvals",
            skip=user.id,
        )
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action=action,
        entity="content",
        entity_id=asset.id,
        diff={"status": {"from": before, "to": to}, "comment": asset.review_comment},
    )
    await session.commit()
    await session.refresh(asset)
    return asset


def _check_images_changeable(asset: ContentAsset) -> None:
    if asset.format == "reel":
        raise AppError(409, "is_reel", "Reels use their video. Change it in the Reel editor.")
    if asset.status not in ("draft", "in_review", "approved"):
        raise AppError(
            409, "invalid_transition", f"Images can't be changed on a post that is {asset.status}"
        )
    if asset.image_pending:
        raise AppError(409, "image_pending", "New images are already being made for this post")


async def request_images(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    content_id: uuid.UUID,
    slot: int | None,
    feedback: str | None = None,
    mode: str = "new",
) -> ContentAsset:
    """Remake the post's image(s), or one carousel slide's, in the background worker,
    following the team's notes when there are any (`mode` "edit" changes the current
    image, "new" makes a fresh scene). A new image on an approved post sends it back
    to review, like a text edit."""
    from app.ai.images.creative import blocked_reason
    from app.modules.jobs import service as jobs

    asset = await get_content(session, workspace_id, content_id)
    _check_images_changeable(asset)
    reason = blocked_reason(feedback or "")
    if reason:
        raise AppError(422, "blocked_request", reason)
    if mode == "edit":
        targets = [i for i in asset.images or [] if slot is None or i.get("slot") == slot]
        if not targets:
            raise AppError(
                409, "no_image", "There is no image to change yet. Choose New scene instead."
            )
        if not all(i.get("raw_key") for i in targets):
            raise AppError(
                409,
                "not_editable",
                "This image was made before “Change this image” existed. Choose New scene instead.",
            )
    if asset.status == "approved":
        set_status(session, asset, "in_review", actor_id=user.id, note="new image")
    asset.brief = {
        **{k: v for k, v in (asset.brief or {}).items() if k != "image_error"},
        "image_pending": True,
    }
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="regenerate_image",
        entity="content",
        entity_id=asset.id,
        diff={"slot": slot, "mode": mode, "feedback": feedback},
    )
    await session.commit()
    try:
        pool = await jobs.get_pool()  # module lookup: tests swap in a fake queue
        await pool.enqueue_job("illustrate_job", str(asset.id), slot, feedback, mode)
    except Exception as exc:
        asset.brief = {k: v for k, v in asset.brief.items() if k != "image_pending"}
        await session.commit()
        raise AppError(503, "queue_unavailable", "Background queue is unavailable") from exc
    await session.refresh(asset)
    return asset


async def restore_image(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    content_id: uuid.UUID,
    image_id: str,
) -> ContentAsset:
    """Bring back an earlier version of one image; the current one becomes a previous
    version, so this can be undone the same way. Approved posts go back to review."""
    asset = await get_content(session, workspace_id, content_id)
    _check_images_changeable(asset)
    images = [dict(i) for i in asset.images or []]
    for n, cur in enumerate(images):
        earlier = list(cur.get("previous") or [])
        pick = next((p for p in earlier if p.get("id") == image_id), None)
        if pick is None:
            continue
        others = [p for p in earlier if p.get("id") != image_id]
        demoted = {k: v for k, v in cur.items() if k != "previous"}
        images[n] = {**demoted, **pick, "previous": [demoted, *others]}
        break
    else:
        raise AppError(404, "not_found", "That earlier image wasn't found")
    if asset.status == "approved":
        set_status(session, asset, "in_review", actor_id=user.id, note="earlier image restored")
    asset.images = images
    asset.updated_at = datetime.now(UTC)
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="restore_image",
        entity="content",
        entity_id=asset.id,
        diff={"image_id": image_id},
    )
    await session.commit()
    await session.refresh(asset)
    return asset


async def mark_posted(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    content_id: uuid.UUID,
    url: str | None,
) -> ContentAsset:
    """Hand-off: someone shared the post from their phone; record it as published."""
    asset = await get_content(session, workspace_id, content_id)
    if asset.status not in POSTABLE:
        raise AppError(
            409, "invalid_transition", f"Can't mark content that is {asset.status} as posted"
        )
    before = asset.status
    asset.published_at = datetime.now(UTC)
    asset.published_url = url
    asset.publish_error = None
    if not asset.external_id:
        asset.external_id = f"handoff-{asset.id.hex[:16]}"
    set_status(session, asset, "published", actor_id=user.id, source="handoff")
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="publish",
        entity="content",
        entity_id=asset.id,
        diff={"status": {"from": before, "to": "published"}, "publisher": "handoff", "url": url},
    )
    await session.commit()
    await session.refresh(asset)
    return asset


async def delete_content(
    session: AsyncSession, workspace_id: uuid.UUID, user: User, content_id: uuid.UUID
) -> None:
    """Delete a post that hasn't gone out yet, with its history and image files.

    Versions and status history go with it (ON DELETE CASCADE); a reel project or a
    competitor idea that pointed at it is unlinked (SET NULL), and the idea can be
    picked again. Published posts stay: they are the record of what went out."""
    asset = await get_content(session, workspace_id, content_id)
    if asset.status == "published" or asset.published_at or asset.external_id:
        raise AppError(
            409,
            "already_published",
            "This post is already published, so it can't be deleted. It stays in your history.",
        )
    ideas = await session.scalars(
        select(ContentIdea).where(
            ContentIdea.workspace_id == workspace_id, ContentIdea.content_id == asset.id
        )
    )
    for idea in ideas:
        idea.content_id = None
        if idea.status == "used":
            idea.status = "new"
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="delete",
        entity="content",
        entity_id=asset.id,
        diff={"title": asset.title, "status": asset.status, "format": asset.format},
    )
    prefix = f"content/{workspace_id}/{asset.id}/"
    await session.delete(asset)
    await session.commit()
    store = get_store()
    try:
        keys = [key for key, _ in await store.listing(prefix)]
    except Exception:  # the post is gone; leftover files must not fail the request
        log.warning("could not list a deleted post's images", extra={"prefix": prefix})
        return
    for key in keys:
        try:
            await store.delete(key)
        except Exception:
            log.warning("could not delete a stored image", extra={"key": key})
