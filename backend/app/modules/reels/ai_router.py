import os
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.config import get_settings
from app.core.errors import AppError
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
async def create_ai_reel(
    session: SessionDep,
    ctx: Editor,
    data: Annotated[str, Form(max_length=4000)],
    photos: Annotated[list[UploadFile] | None, File()] = None,
) -> ReelRead:
    """Describe the reel (multipart: `data` is the AIReelCreate JSON) and optionally add
    photos of the product (`photos`, JPEG, PNG or WebP): the AI looks at them while it
    writes the script (poll the reel for plan.script_status) and the product scenes show
    them."""
    try:
        body = AIReelCreate.model_validate_json(data)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors(include_url=False)) from exc
    s = get_settings()
    files = [f for f in photos or [] if f.filename]
    if len(files) > s.ai_reel_max_photos:
        raise AppError(422, "too_many_photos", f"Add up to {s.ai_reel_max_photos} photos")
    cleaned: list[service.Photo] = []
    for f in files:
        name = os.path.basename(f.filename or "photo")[:120]
        raw = await f.read(s.image_max_bytes + 1)
        if len(raw) > s.image_max_bytes:
            raise AppError(413, "file_too_large", f"{name}: photos must be 10 MB or smaller")
        if not raw:
            raise AppError(422, "empty_file", f"{name} is empty")
        cleaned.append(service.clean_photo(os.path.splitext(name)[0], raw))
    p = await service.create(session, ctx.workspace_id, ctx.user.id, body, cleaned)
    return to_read(p)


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
