"""Campaigns: CRUD, real progress, and the "AI campaign outline" agent run."""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.errors import AppError
from app.modules.brands.service import get_brand
from app.modules.campaigns.models import Campaign
from app.modules.campaigns.schemas import (
    CampaignCreate,
    CampaignRead,
    CampaignStrategy,
    CampaignUpdate,
)
from app.modules.content.models import ContentAsset
from app.modules.workflows.models import WorkflowRun

APPROVED_OR_LATER = ("approved", "scheduled", "published")
AGENT_CHANNELS = ("instagram", "linkedin", "facebook")  # what the drafting agents support
GOAL_FOR = {
    "Brand awareness": "Brand awareness",
    "Engagement": "Engagement",
    "Lead generation": "Lead generation",
    "Sales / conversion": "Product promotion",
}


async def get_campaign(session: AsyncSession, workspace_id: uuid.UUID, cid: uuid.UUID) -> Campaign:
    c = await session.scalar(
        select(Campaign).where(Campaign.id == cid, Campaign.workspace_id == workspace_id)
    )
    if not c:
        raise AppError(404, "not_found", "Campaign not found")
    return c


async def _counts(session: AsyncSession, ids: list[uuid.UUID]) -> dict[uuid.UUID, dict[str, int]]:
    if not ids:
        return {}
    rows = await session.execute(
        select(ContentAsset.campaign_id, ContentAsset.status, func.count())
        .where(ContentAsset.campaign_id.in_(ids), ContentAsset.deleted_at.is_(None))
        .group_by(ContentAsset.campaign_id, ContentAsset.status)
    )
    out: dict[uuid.UUID, dict[str, int]] = {}
    for cid, status, n in rows.all():
        if cid is not None:
            out.setdefault(cid, {})[status] = int(n)
    return out


async def _runs(session: AsyncSession, ids: list[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    wanted = [i for i in ids if i]
    if not wanted:
        return {}
    rows = await session.execute(
        select(WorkflowRun.id, WorkflowRun.status).where(WorkflowRun.id.in_(wanted))
    )
    return {rid: st for rid, st in rows.all()}


def _read(c: Campaign, counts: dict[str, int], run_status: str | None) -> CampaignRead:
    linked = sum(counts.values())
    in_review = counts.get("in_review", 0)
    status = c.status
    if status in ("planning", "active") and in_review:
        status = "needs_review"
    return CampaignRead(
        id=c.id,
        brand_id=c.brand_id,
        name=c.name,
        objective=c.objective,
        audience_message=c.audience_message,
        start_date=c.start_date,
        end_date=c.end_date,
        channels=c.channels,
        status=status,
        planned_count=max(c.planned_count, linked),
        approved_count=sum(counts.get(s, 0) for s in APPROVED_OR_LATER),
        in_review_count=in_review,
        strategy=CampaignStrategy.model_validate(c.strategy) if c.strategy else None,
        run_id=c.run_id,
        run_status=run_status,
        created_at=c.created_at,
    )


async def to_read(session: AsyncSession, c: Campaign) -> CampaignRead:
    counts = await _counts(session, [c.id])
    runs = await _runs(session, [c.run_id])
    return _read(c, counts.get(c.id, {}), runs.get(c.run_id) if c.run_id else None)


async def list_campaigns(session: AsyncSession, workspace_id: uuid.UUID) -> list[CampaignRead]:
    rows = (
        await session.scalars(
            select(Campaign)
            .where(Campaign.workspace_id == workspace_id)
            .order_by(Campaign.start_date.desc(), Campaign.created_at.desc())
        )
    ).all()
    counts = await _counts(session, [c.id for c in rows])
    runs = await _runs(session, [c.run_id for c in rows])
    return [_read(c, counts.get(c.id, {}), runs.get(c.run_id) if c.run_id else None) for c in rows]


async def start_outline(
    session: AsyncSession, c: Campaign, user_id: uuid.UUID, posts: int
) -> WorkflowRun:
    """Strategy agent -> parallel drafts -> validation -> approval -> slot proposal."""
    from app.modules.workflows import service as workflows
    from app.modules.workflows.schemas import CampaignRunIn

    channels = [ch for ch in c.channels if ch in AGENT_CHANNELS] or ["instagram"]
    run = await workflows.create_run(
        session,
        c.workspace_id,
        user_id,
        CampaignRunIn(
            brand_id=c.brand_id,
            campaign_id=c.id,
            objective=f"{c.name}. {c.audience_message}"[:2000],
            channels=channels,
            posts=posts,
            goal=GOAL_FOR.get(c.objective, "Brand awareness"),
        ),
    )
    c.run_id = run.id
    c.planned_count = max(c.planned_count, posts)
    await session.commit()
    return run


async def create_campaign(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, data: CampaignCreate
) -> Campaign:
    await get_brand(session, workspace_id, data.brand_id)
    c = Campaign(
        workspace_id=workspace_id,
        brand_id=data.brand_id,
        name=data.name.strip(),
        objective=data.objective,
        audience_message=data.audience_message.strip(),
        start_date=data.start_date.astimezone(UTC),
        end_date=data.end_date.astimezone(UTC),
        channels=list(dict.fromkeys(data.channels)),
        status="planning",
        planned_count=data.posts if data.generate else 0,
        created_by=user_id,
    )
    session.add(c)
    await session.flush()
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="create",
        entity="campaign",
        entity_id=c.id,
        diff={"name": c.name, "generate": data.generate},
    )
    await session.commit()
    await session.refresh(c)
    if data.generate:
        await start_outline(session, c, user_id, data.posts)
        await session.refresh(c)
    return c


async def update_campaign(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    cid: uuid.UUID,
    data: CampaignUpdate,
) -> Campaign:
    c = await get_campaign(session, workspace_id, cid)
    changes: dict[str, Any] = data.model_dump(exclude_unset=True)
    for key, value in changes.items():
        if key in ("start_date", "end_date") and value is not None:
            value = value.astimezone(UTC)
        if key == "channels" and value is not None:
            value = list(dict.fromkeys(value))
        if isinstance(value, str):
            value = value.strip()
        setattr(c, key, value)
    if c.end_date < c.start_date:
        raise AppError(422, "validation_error", "End date must be on or after the start date")
    c.updated_at = datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="update",
        entity="campaign",
        entity_id=c.id,
        diff={k: str(v) for k, v in changes.items()},
    )
    await session.commit()
    await session.refresh(c)
    return c
