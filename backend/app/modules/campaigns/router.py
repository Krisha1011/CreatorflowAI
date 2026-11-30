import uuid
from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.modules.campaigns import service
from app.modules.campaigns.schemas import (
    CampaignCreate,
    CampaignList,
    CampaignRead,
    CampaignUpdate,
    GenerateOutlineIn,
)
from app.modules.workspaces.models import CAN_EDIT

router = APIRouter(prefix="/campaigns", tags=["campaigns"])

Editor = Annotated[
    WorkspaceCtx, Depends(require_role(CAN_EDIT, "Only owners and editors can manage campaigns"))
]


@router.get("", response_model=CampaignList)
async def list_campaigns(session: SessionDep, ctx: Ctx) -> CampaignList:
    return CampaignList(items=await service.list_campaigns(session, ctx.workspace_id))


@router.post("", response_model=CampaignRead, status_code=201)
async def create_campaign(data: CampaignCreate, session: SessionDep, ctx: Editor) -> CampaignRead:
    """Create a campaign; with `generate` the agents draft its posts (see run_id)."""
    c = await service.create_campaign(session, ctx.workspace_id, ctx.user.id, data)
    return await service.to_read(session, c)


@router.get("/{campaign_id}", response_model=CampaignRead)
async def get_campaign(campaign_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> CampaignRead:
    return await service.to_read(
        session, await service.get_campaign(session, ctx.workspace_id, campaign_id)
    )


@router.patch("/{campaign_id}", response_model=CampaignRead)
async def update_campaign(
    campaign_id: uuid.UUID, data: CampaignUpdate, session: SessionDep, ctx: Editor
) -> CampaignRead:
    c = await service.update_campaign(session, ctx.workspace_id, ctx.user.id, campaign_id, data)
    return await service.to_read(session, c)


@router.post("/{campaign_id}/generate", response_model=CampaignRead, status_code=202)
async def generate_outline(
    campaign_id: uuid.UUID, session: SessionDep, ctx: Editor, data: GenerateOutlineIn | None = None
) -> CampaignRead:
    """Create (another) AI campaign outline: strategy + drafts for this campaign."""
    c = await service.get_campaign(session, ctx.workspace_id, campaign_id)
    await service.start_outline(session, c, ctx.user.id, (data or GenerateOutlineIn()).posts)
    await session.refresh(c)
    return await service.to_read(session, c)
