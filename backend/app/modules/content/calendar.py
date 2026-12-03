"""Content Calendar: list by date range, add planned items, drag-to-reschedule.

Times are stored in UTC; the UI shows them in the workspace time zone.
"""

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.guardrails.content_checks import BrandRules, validate_draft
from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.audit import audit
from app.core.errors import AppError
from app.modules.brands.schemas import Platform
from app.modules.brands.service import get_brand, latest_guidelines
from app.modules.campaigns.models import Campaign
from app.modules.content.models import ContentAsset, ContentStatusHistory, ContentVersion
from app.modules.content.schemas import ContentFormat, ContentRead, DraftPayload
from app.modules.content.service import get_content
from app.modules.workspaces.models import CAN_EDIT

router = APIRouter(prefix="/calendar", tags=["calendar"])

Editor = Annotated[
    WorkspaceCtx, Depends(require_role(CAN_EDIT, "Only owners and editors can plan the calendar"))
]


class CalendarPage(BaseModel):
    items: list[ContentRead]
    next_cursor: str | None = None


class PlannedItemIn(BaseModel):
    brand_id: uuid.UUID
    title: str = Field(min_length=1, max_length=200)
    platform: Platform
    format: ContentFormat
    scheduled_at: datetime
    campaign_id: uuid.UUID | None = None


class RescheduleIn(BaseModel):
    scheduled_at: datetime


def _utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


async def check_slot(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    when: datetime,
    campaign_id: uuid.UUID | None,
) -> None:
    """A slot must be in the future and inside its campaign's dates."""
    if when <= datetime.now(UTC):
        raise AppError(422, "in_past", "Pick a time in the future", {"field": "scheduled_at"})
    if campaign_id:
        camp = await session.scalar(
            select(Campaign).where(
                Campaign.id == campaign_id, Campaign.workspace_id == workspace_id
            )
        )
        if camp is None:
            raise AppError(404, "not_found", "Campaign not found")
        if not camp.start_date <= when <= camp.end_date:
            raise AppError(
                422,
                "outside_campaign",
                f"Must be within the dates of “{camp.name}”",
                {"field": "scheduled_at"},
            )


@router.get("", response_model=CalendarPage)
async def calendar(
    session: SessionDep,
    ctx: Ctx,
    from_: Annotated[datetime | None, Query(alias="from")] = None,
    to: datetime | None = None,
    platform: Platform | None = None,
    campaign_id: uuid.UUID | None = None,
) -> CalendarPage:
    """Every item with a slot in [from, to): scheduled, published, failed or planned."""
    stmt = select(ContentAsset).where(
        ContentAsset.workspace_id == ctx.workspace_id,
        ContentAsset.deleted_at.is_(None),
        ContentAsset.scheduled_at.is_not(None),
    )
    if from_:
        stmt = stmt.where(ContentAsset.scheduled_at >= _utc(from_))
    if to:
        stmt = stmt.where(ContentAsset.scheduled_at < _utc(to))
    if platform:
        stmt = stmt.where(ContentAsset.platform == platform)
    if campaign_id:
        stmt = stmt.where(ContentAsset.campaign_id == campaign_id)
    rows = await session.scalars(stmt.order_by(ContentAsset.scheduled_at).limit(500))
    return CalendarPage(items=[ContentRead.model_validate(a) for a in rows])


@router.post("", response_model=ContentRead, status_code=201)
async def add_planned(data: PlannedItemIn, session: SessionDep, ctx: Editor) -> ContentRead:
    """Reserve a slot with an empty draft (write it later in the editor or the Studio)."""
    await get_brand(session, ctx.workspace_id, data.brand_id)
    when = _utc(data.scheduled_at)
    await check_slot(session, ctx.workspace_id, when, data.campaign_id)
    g = await latest_guidelines(session, ctx.workspace_id, data.brand_id)
    payload = DraftPayload(hook="", body="", cta="", hashtags=[], visual_brief="")
    report = validate_draft(
        payload,
        fmt=data.format,
        platform=data.platform,
        rules=BrandRules(g.words_to_avoid, g.claims_to_avoid, g.hashtag_policy),
    )
    asset = ContentAsset(
        workspace_id=ctx.workspace_id,
        brand_id=data.brand_id,
        campaign_id=data.campaign_id,
        title=data.title.strip(),
        format=data.format,
        platform=data.platform,
        status="draft",
        scheduled_at=when,
        brief={"planned": True},
        current=payload.model_dump(mode="json"),
        validation=report.model_dump(mode="json"),
        sources=[],
        created_by=ctx.user.id,
    )
    session.add(asset)
    await session.flush()
    session.add(
        ContentVersion(
            workspace_id=ctx.workspace_id,
            content_id=asset.id,
            version=1,
            payload=asset.current,
            validation=asset.validation,
            sources=[],
            edited_by_user=True,
            author=ctx.user.name,
            author_id=ctx.user.id,
            guideline_version=g.version,
        )
    )
    session.add(
        ContentStatusHistory(
            workspace_id=ctx.workspace_id,
            content_id=asset.id,
            from_status=None,
            to_status="draft",
            actor_id=ctx.user.id,
            note="planned on the calendar",
        )
    )
    audit(
        session,
        actor_id=ctx.user.id,
        workspace_id=ctx.workspace_id,
        action="plan",
        entity="content",
        entity_id=asset.id,
        diff={"scheduled_at": when.isoformat()},
    )
    await session.commit()
    await session.refresh(asset)
    return ContentRead.model_validate(asset)


@router.patch("/{content_id}", response_model=ContentRead)
async def reschedule(
    content_id: uuid.UUID, data: RescheduleIn, session: SessionDep, ctx: Editor
) -> ContentRead:
    """Drag-to-reschedule. Published items are history and can't move."""
    asset = await get_content(session, ctx.workspace_id, content_id)
    if asset.status == "published":
        raise AppError(409, "invalid_transition", "Published posts can't be rescheduled")
    when = _utc(data.scheduled_at)
    await check_slot(session, ctx.workspace_id, when, asset.campaign_id)
    before = asset.scheduled_at
    asset.scheduled_at = when
    asset.publish_attempts = 0  # hand-off: a new reminder for the new time
    asset.updated_at = datetime.now(UTC)
    audit(
        session,
        actor_id=ctx.user.id,
        workspace_id=ctx.workspace_id,
        action="reschedule",
        entity="content",
        entity_id=asset.id,
        diff={
            "scheduled_at": {"from": before.isoformat() if before else None, "to": when.isoformat()}
        },
    )
    await session.commit()
    await session.refresh(asset)
    return ContentRead.model_validate(asset)
