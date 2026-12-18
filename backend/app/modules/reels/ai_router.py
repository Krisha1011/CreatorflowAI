import uuid
from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.modules.reels import ai_service as service
from app.modules.reels import service as reels
from app.modules.reels.schemas import (
    AIReelCreate,
    AIReelSettings,
    ReelList,
    ReelRead,
    ScriptPatch,
    to_read,
)
from app.modules.workspaces.models import CAN_EDIT

router = APIRouter(prefix="/ai-reels", tags=["ai-reels"])

Editor = Annotated[
    WorkspaceCtx, Depends(require_role(CAN_EDIT, "Only owners and editors can make reels"))
]


@router.get("/settings", response_model=AIReelSettings)
async def ai_reel_settings(session: SessionDep, ctx: Ctx) -> AIReelSettings:
    """Whether AI reels are turned on, and the choices for the form."""
    return await service.settings_read(session, ctx.workspace_id)


@router.get("", response_model=ReelList)
async def list_ai_reels(
    session: SessionDep, ctx: Ctx, brand_id: uuid.UUID | None = None
) -> ReelList:
    rows = await reels.list_projects(session, ctx.workspace_id, brand_id, kind="ai")
    return ReelList(items=[to_read(p) for p in rows])


@router.post("", response_model=ReelRead, status_code=201)
async def create_ai_reel(data: AIReelCreate, session: SessionDep, ctx: Editor) -> ReelRead:
    """Describe the reel (and optionally link a product page or blog post): the AI writes
    its script (poll the reel for plan.script_status)."""
    return to_read(await service.create(session, ctx.workspace_id, ctx.user.id, data))


@router.post("/{reel_id}/script", response_model=ReelRead, status_code=202)
async def rewrite_script(reel_id: uuid.UUID, session: SessionDep, ctx: Editor) -> ReelRead:
    """Write a new script for the same request."""
    return to_read(await service.rewrite_script(session, ctx.workspace_id, reel_id))


@router.patch("/{reel_id}/script", response_model=ReelRead)
async def edit_script(
    reel_id: uuid.UUID, data: ScriptPatch, session: SessionDep, ctx: Editor
) -> ReelRead:
    """Change the script's lines, the voice or the style before making the reel."""
    p = await service.edit_script(session, ctx.workspace_id, ctx.user.id, reel_id, data)
    return to_read(p)


@router.post("/{reel_id}/build", response_model=ReelRead, status_code=202)
async def build_reel(reel_id: uuid.UUID, session: SessionDep, ctx: Editor) -> ReelRead:
    """Make the reel from its script: pictures, AI voice, subtitles, then the MP4 (poll
    the reel for plan.build_status, then render_status)."""
    return to_read(await service.build(session, ctx.workspace_id, ctx.user.id, reel_id))


@router.post("/{reel_id}/scenes/{scene_id}/swap", response_model=ReelRead, status_code=202)
async def swap_picture(
    reel_id: uuid.UUID, scene_id: str, session: SessionDep, ctx: Editor
) -> ReelRead:
    """Give one scene another picture and make the reel again."""
    p = await service.swap_picture(session, ctx.workspace_id, ctx.user.id, reel_id, scene_id)
    return to_read(p)
