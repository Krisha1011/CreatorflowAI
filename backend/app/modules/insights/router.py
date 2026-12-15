from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.modules.insights import service
from app.modules.insights.schemas import (
    AnalyticsRead,
    DashboardRead,
    ImageLimitIn,
    ReelLimitIn,
    UsageRead,
)
from app.modules.workspaces.models import OWNER_ONLY, SEES_COST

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
    """Real activity: posts created, approved and published, review time, AI usage.
    Only the owner gets the AI cost."""
    out = await service.analytics(session, ctx.workspace_id, days)
    if ctx.role not in SEES_COST:
        out.ai = out.ai.model_copy(
            update={"cost_usd": None, "text_cost_usd": None, "image_cost_usd": None}
        )
    return out


@router.get("/usage", response_model=UsageRead)
async def usage(session: SessionDep, ctx: Owner) -> UsageRead:
    """Owner: this month's real LLM calls, tokens and estimated cost."""
    return await service.usage(session, ctx.workspace_id)


@router.put("/usage/image-limit", response_model=UsageRead)
async def set_image_limit(data: ImageLimitIn, session: SessionDep, ctx: Owner) -> UsageRead:
    """Owner: the workspace's monthly image limit (0 turns image generation off)."""
    return await service.set_image_limit(session, ctx.workspace_id, ctx.user.id, data.limit)


@router.put("/usage/reel-limit", response_model=UsageRead)
async def set_reel_limit(data: ReelLimitIn, session: SessionDep, ctx: Owner) -> UsageRead:
    """Owner: the workspace's monthly reel limit (0 turns making reels off)."""
    from app.modules.reels.service import set_reel_limit as save_limit

    await save_limit(session, ctx.workspace_id, ctx.user.id, data.limit)
    return await service.usage(session, ctx.workspace_id)
