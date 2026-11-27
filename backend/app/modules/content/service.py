"""Content business rules: generation requests, editing (new versions), review states.

Status machine (Phase 4 part; scheduling/publishing arrive in Phase 6):
    draft --submit--> in_review --approve--> approved
      ^                   |
      +--request-changes--+
Editing an approved/scheduled item sends it back to in_review. Anything else: 409.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.guardrails.content_checks import BrandRules, validate_draft
from app.core.audit import audit
from app.core.errors import AppError
from app.modules.auth.models import User
from app.modules.brands.service import get_brand, latest_guidelines
from app.modules.content.models import ContentAsset, ContentVersion
from app.modules.content.schemas import (
    MVP_FORMATS,
    ContentPatch,
    GenerateIn,
)
from app.modules.jobs import service as jobs
from app.modules.jobs.models import Job
from app.modules.workspaces.models import CAN_EDIT, CAN_REVIEW, Role

NOT_FOUND = AppError(404, "not_found", "Content not found")

TRANSITIONS: dict[str, tuple[set[str], str, frozenset[Role]]] = {
    "submit": ({"draft"}, "in_review", CAN_EDIT),
    "approve": ({"in_review"}, "approved", CAN_REVIEW),
    "request-changes": ({"in_review"}, "draft", CAN_REVIEW),
}


async def request_generation(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, req: GenerateIn
) -> Job:
    if req.format not in MVP_FORMATS:
        raise AppError(
            422,
            "format_unavailable",
            "This format isn't available yet. Use a caption, carousel or LinkedIn post.",
        )
    if req.format == "linkedin_post" and req.platform != "linkedin":
        raise AppError(422, "validation_error", "LinkedIn posts must target LinkedIn.")
    await get_brand(session, workspace_id, req.brand_id)
    return await jobs.enqueue(
        session,
        workspace_id=workspace_id,
        user_id=user_id,
        job_type="generate_content",
        function="generate_content_job",
        input=req.model_dump(mode="json"),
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
) -> ContentAsset:
    """Manual edit: a new version marked edited_by_user, re-validated."""
    asset = await get_content(session, workspace_id, content_id)
    if asset.status == "published":
        raise AppError(409, "invalid_transition", "Published content can't be edited")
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
            asset.status = "in_review"  # edits after approval need a fresh review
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
    if asset.status not in allowed_from:
        raise AppError(
            409,
            "invalid_transition",
            f"Can't {action.replace('-', ' ')} content that is {asset.status}",
        )
    if action == "submit" and asset.validation.get("errors"):
        raise AppError(
            409, "validation_failed", "Fix the validation errors before sending for review"
        )
    before = asset.status
    asset.status = to
    # A reviewer's note is kept only while the draft is sent back for changes.
    asset.review_comment = (
        ((comment or "").strip() or None) if action == "request-changes" else None
    )
    asset.updated_at = datetime.now(UTC)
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
