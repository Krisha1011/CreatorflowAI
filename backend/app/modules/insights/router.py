from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.modules.insights import service
from app.modules.insights.schemas import (
    AnalyticsRead,
    DashboardRead,
    ImageLimitIn,
    IntegrationRead,
    UsageRead,
)
from app.modules.workspaces.models import OWNER_ONLY

Owner = Annotated[
    WorkspaceCtx, Depends(require_role(OWNER_ONLY, "Only the workspace owner can change limits"))
]

router = APIRouter(tags=["insights"])


@router.get("/dashboard/summary", response_model=DashboardRead)
async def dashboard_summary(session: SessionDep, ctx: Ctx) -> DashboardRead:
    """The Overview: real counts from this workspace (last 30 days vs the 30 before)."""
    return await service.dashboard(session, ctx.workspace_id)


@router.get("/analytics", response_model=AnalyticsRead)
async def analytics(
    session: SessionDep,
    ctx: Ctx,
    days: Annotated[int, Query(ge=7, le=90)] = 30,
) -> AnalyticsRead:
    """Real activity: posts created, approved and published, review time, AI usage."""
    return await service.analytics(session, ctx.workspace_id, days)


@router.get("/usage", response_model=UsageRead)
async def usage(session: SessionDep, ctx: Ctx) -> UsageRead:
    """This month's real LLM calls, tokens and estimated cost."""
    return await service.usage(session, ctx.workspace_id)


@router.put("/usage/image-limit", response_model=UsageRead)
async def set_image_limit(data: ImageLimitIn, session: SessionDep, ctx: Owner) -> UsageRead:
    """Owner: the workspace's monthly image limit (0 turns image generation off)."""
    return await service.set_image_limit(session, ctx.workspace_id, ctx.user.id, data.limit)


@router.get("/integrations", response_model=list[IntegrationRead])
async def integrations(ctx: Ctx) -> list[IntegrationRead]:
    """Social accounts. None can be connected yet: publishing is simulated."""
    return service.integrations()
