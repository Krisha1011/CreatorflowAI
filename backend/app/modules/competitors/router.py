import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.api.deps import SessionDep, WorkspaceCtx, require_role
from app.modules.competitors import insight_service, service
from app.modules.competitors.schemas import (
    CompetitorIn,
    CompetitorList,
    CompetitorRead,
    CompetitorUpdate,
    DiscoverIn,
    IdeaRead,
    IdeaUpdate,
    IdeaUsed,
    InsightsRead,
)
from app.modules.workspaces.models import CAN_EDIT, OWNER_ONLY

# Editors see the competitors (useful when writing); only the owner changes the list.
Viewer = Annotated[WorkspaceCtx, Depends(require_role(CAN_EDIT, "Your role can't see competitors"))]
Owner = Annotated[
    WorkspaceCtx, Depends(require_role(OWNER_ONLY, "Only the owner manages competitors"))
]

router = APIRouter(prefix="/brands/{brand_id}/competitors", tags=["competitors"])


@router.get("", response_model=CompetitorList)
async def list_competitors(brand_id: uuid.UUID, session: SessionDep, ctx: Viewer) -> CompetitorList:
    """Followed and suggested competitors, the market searched and the latest run."""
    return await service.listing(session, ctx.workspace_id, brand_id)


@router.post("/discover", response_model=CompetitorList, status_code=202)
async def discover(
    brand_id: uuid.UUID, data: DiscoverIn, session: SessionDep, ctx: Owner
) -> CompetitorList:
    """Find competitors again. Follow the run on /workflows/runs/{run_id}/events."""
    await service.start_discovery(
        session,
        workspace_id=ctx.workspace_id,
        brand_id=brand_id,
        user_id=ctx.user.id,
        market=data.market,
    )
    return await service.listing(session, ctx.workspace_id, brand_id)


@router.get("/insights", response_model=InsightsRead)
async def get_insights(brand_id: uuid.UUID, session: SessionDep, ctx: Viewer) -> InsightsRead:
    """What the followed competitors post, the gaps with our account, and post ideas."""
    return await insight_service.insights(session, ctx.workspace_id, brand_id)


@router.post("/analyse", response_model=InsightsRead, status_code=202)
async def analyse(brand_id: uuid.UUID, session: SessionDep, ctx: Owner) -> InsightsRead:
    """Analyse the followed competitors' posts. Follow the run on /workflows/runs/{id}/events."""
    await insight_service.start_analysis(
        session, workspace_id=ctx.workspace_id, brand_id=brand_id, user_id=ctx.user.id
    )
    return await insight_service.insights(session, ctx.workspace_id, brand_id)


@router.patch("/ideas/{idea_id}", response_model=IdeaRead)
async def update_idea(
    brand_id: uuid.UUID, idea_id: uuid.UUID, data: IdeaUpdate, session: SessionDep, ctx: Viewer
) -> IdeaRead:
    """Mark an idea used (a post was started from it), dismiss it, or bring it back."""
    i = await insight_service.set_idea_status(
        session, ctx.workspace_id, brand_id, idea_id, data.status
    )
    return insight_service.read_idea(i)


@router.post("/ideas/{idea_id}/use", response_model=IdeaUsed, status_code=201)
async def use_idea(
    brand_id: uuid.UUID, idea_id: uuid.UUID, session: SessionDep, ctx: Viewer
) -> IdeaUsed:
    """Pick a ready-made post: it becomes a draft in Content (its image is being made),
    ready to send for approval."""
    cid = await insight_service.use_idea(session, ctx.workspace_id, brand_id, idea_id, ctx.user.id)
    return IdeaUsed(content_id=cid)


@router.post("", response_model=CompetitorRead, status_code=201)
async def add_competitor(
    brand_id: uuid.UUID, data: CompetitorIn, session: SessionDep, ctx: Owner
) -> CompetitorRead:
    """Add one by Instagram username or website: it's checked now."""
    c = await service.add(session, ctx.workspace_id, brand_id, ctx.user.id, data)
    return service.read(c)


@router.patch("/{competitor_id}", response_model=CompetitorRead)
async def update_competitor(
    brand_id: uuid.UUID,
    competitor_id: uuid.UUID,
    data: CompetitorUpdate,
    session: SessionDep,
    ctx: Owner,
) -> CompetitorRead:
    """Follow ("tracked"), dismiss, or move back to suggestions."""
    c = await service.set_status(session, ctx.workspace_id, brand_id, competitor_id, data.status)
    return service.read(c)


@router.delete("/{competitor_id}", status_code=204)
async def delete_competitor(
    brand_id: uuid.UUID, competitor_id: uuid.UUID, session: SessionDep, ctx: Owner
) -> Response:
    await service.remove(session, ctx.workspace_id, brand_id, competitor_id)
    return Response(status_code=204)
