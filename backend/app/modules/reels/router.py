import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Response, UploadFile

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.modules.reels import service
from app.modules.reels.schemas import ReelCreate, ReelList, ReelPatch, ReelRead, to_read
from app.modules.workspaces.models import CAN_EDIT

router = APIRouter(prefix="/reels", tags=["reels"])

Editor = Annotated[
    WorkspaceCtx, Depends(require_role(CAN_EDIT, "Only owners and editors can make reels"))
]


@router.get("", response_model=ReelList)
async def list_reels(session: SessionDep, ctx: Ctx, brand_id: uuid.UUID | None = None) -> ReelList:
    rows = await service.list_projects(session, ctx.workspace_id, brand_id)
    return ReelList(items=[to_read(p) for p in rows])


@router.post("", response_model=ReelRead, status_code=201)
async def create_reel(data: ReelCreate, session: SessionDep, ctx: Editor) -> ReelRead:
    """Start a reel; then upload its clips one by one and call /start."""
    p = await service.create_project(
        session, ctx.workspace_id, ctx.user.id, data.brand_id, data.title, data.use_documents
    )
    return to_read(p)


@router.get("/{reel_id}", response_model=ReelRead)
async def get_reel(reel_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> ReelRead:
    return to_read(await service.get_project(session, ctx.workspace_id, reel_id))


@router.post("/{reel_id}/clips", response_model=ReelRead, status_code=201)
async def upload_clip(
    reel_id: uuid.UUID,
    session: SessionDep,
    ctx: Editor,
    file: Annotated[UploadFile, File()],
) -> ReelRead:
    """One MP4/MOV clip. All clips together: 500 MB and 3 minutes at most."""
    p = await service.add_clip(session, ctx.workspace_id, ctx.user.id, reel_id, file)
    return to_read(p)


@router.delete("/{reel_id}/clips/{clip_id}", response_model=ReelRead)
async def delete_clip(
    reel_id: uuid.UUID, clip_id: str, session: SessionDep, ctx: Editor
) -> ReelRead:
    return to_read(await service.remove_clip(session, ctx.workspace_id, reel_id, clip_id))


@router.post("/{reel_id}/music", response_model=ReelRead)
async def upload_music(
    reel_id: uuid.UUID,
    session: SessionDep,
    ctx: Editor,
    file: Annotated[UploadFile, File()],
) -> ReelRead:
    """The reel's background song (MP3, M4A, AAC, WAV or OGG; 25 MB and 15 minutes at
    most), replacing the one before. Turn it on and set how it plays in edit.music."""
    p = await service.set_music(session, ctx.workspace_id, ctx.user.id, reel_id, file)
    return to_read(p)


@router.delete("/{reel_id}/music", response_model=ReelRead)
async def delete_music(reel_id: uuid.UUID, session: SessionDep, ctx: Editor) -> ReelRead:
    return to_read(await service.remove_music(session, ctx.workspace_id, ctx.user.id, reel_id))


@router.post("/{reel_id}/voices", response_model=ReelRead, status_code=201)
async def upload_voice(
    reel_id: uuid.UUID,
    session: SessionDep,
    ctx: Editor,
    file: Annotated[UploadFile, File()],
) -> ReelRead:
    """A recorded voiceover (the browser's WebM, or MP3, M4A, WAV...; 20 MB and 3 minutes
    at most), made into M4A. The new one is the last in `voices`: place it with
    edit.voiceovers."""
    p = await service.add_voice(session, ctx.workspace_id, ctx.user.id, reel_id, file)
    return to_read(p)


@router.delete("/{reel_id}/voices/{voice_id}", response_model=ReelRead)
async def delete_voice(
    reel_id: uuid.UUID, voice_id: str, session: SessionDep, ctx: Editor
) -> ReelRead:
    p = await service.remove_voice(session, ctx.workspace_id, ctx.user.id, reel_id, voice_id)
    return to_read(p)


@router.post("/{reel_id}/start", response_model=ReelRead, status_code=202)
async def start_editing(reel_id: uuid.UUID, session: SessionDep, ctx: Editor) -> ReelRead:
    """Uploads done: make preview copies and thumbnails, then the AI suggestions."""
    return to_read(await service.start_editing(session, ctx.workspace_id, ctx.user.id, reel_id))


@router.patch("/{reel_id}", response_model=ReelRead)
async def save_reel(
    reel_id: uuid.UUID, data: ReelPatch, session: SessionDep, ctx: Editor
) -> ReelRead:
    """Save the edit list and/or the post text."""
    return to_read(await service.save(session, ctx.workspace_id, ctx.user.id, reel_id, data))


@router.post("/{reel_id}/ai", response_model=ReelRead, status_code=202)
async def retry_ai(reel_id: uuid.UUID, session: SessionDep, ctx: Editor) -> ReelRead:
    """Ask the AI for new suggestions (hooks, caption, best moments, cover)."""
    return to_read(await service.retry_ai(session, ctx.workspace_id, reel_id))


@router.post("/{reel_id}/subtitles", response_model=ReelRead, status_code=202)
async def make_subtitles(reel_id: uuid.UUID, session: SessionDep, ctx: Editor) -> ReelRead:
    """Have the AI write timed subtitles for what is said (poll the reel for subs_status);
    they replace any made before and turn subtitles on."""
    return to_read(await service.request_subtitles(session, ctx.workspace_id, reel_id))


@router.post("/{reel_id}/render", response_model=ReelRead, status_code=202)
async def render_reel(reel_id: uuid.UUID, session: SessionDep, ctx: Editor) -> ReelRead:
    """Create reel: the server makes the final MP4 (poll the reel for progress)."""
    return to_read(await service.request_render(session, ctx.workspace_id, ctx.user.id, reel_id))


@router.delete("/{reel_id}", status_code=204)
async def delete_reel(reel_id: uuid.UUID, session: SessionDep, ctx: Editor) -> Response:
    await service.delete_project(session, ctx.workspace_id, ctx.user.id, reel_id)
    return Response(status_code=204)
