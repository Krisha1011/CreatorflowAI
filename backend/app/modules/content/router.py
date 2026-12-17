import uuid
from typing import Annotated, get_args

from fastapi import APIRouter, Depends, Query, Response

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.errors import AppError
from app.modules.content import service
from app.modules.content.models import ContentAsset
from app.modules.content.schemas import (
    ContentDetail,
    ContentList,
    ContentPatch,
    ContentRead,
    ContentStatus,
    ContentVersionRead,
    GenerateIn,
    JobRef,
    MarkPostedIn,
    RegenerateImagesIn,
    ReviewIn,
    ReviseIn,
)
from app.modules.workspaces.models import CAN_EDIT, CAN_EDIT_CONTENT, OWNER_ONLY

router = APIRouter(prefix="/content", tags=["content"])

Editor = Annotated[
    WorkspaceCtx, Depends(require_role(CAN_EDIT, "Only owners and editors can create content"))
]
Remover = Annotated[
    WorkspaceCtx, Depends(require_role(CAN_EDIT, "Only owners and editors can delete posts"))
]
# Sharing to the brand's social accounts (hand-off) is the owner's job.
Poster = Annotated[
    WorkspaceCtx, Depends(require_role(OWNER_ONLY, "Only owners post to social media"))
]


async def _detail(session: SessionDep, asset: ContentAsset) -> ContentDetail:
    vs = await service.versions(session, asset)
    return ContentDetail(
        **ContentRead.model_validate(asset).model_dump(),
        versions=[ContentVersionRead.model_validate(v) for v in vs],
    )


@router.post("/generate", response_model=JobRef, status_code=202)
async def generate(data: GenerateIn, session: SessionDep, ctx: Editor) -> JobRef:
    """Start a single-post agent run; follow it on GET /workflows/runs/{run_id}/events."""
    run = await service.request_generation(session, ctx.workspace_id, ctx.user.id, data)
    return JobRef(job_id=run.id, run_id=run.id)


@router.get("", response_model=ContentList)
async def list_content(
    session: SessionDep,
    ctx: Ctx,
    status: Annotated[str | None, Query(description="Comma-separated statuses")] = None,
    brand_id: uuid.UUID | None = None,
    campaign_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> ContentList:
    statuses = [s for s in status.split(",") if s] if status else None
    unknown = set(statuses or []) - set(get_args(ContentStatus))
    if unknown:
        raise AppError(422, "validation_error", f"Unknown status: {', '.join(sorted(unknown))}")
    items = await service.list_content(
        session,
        ctx.workspace_id,
        statuses=statuses,
        brand_id=brand_id,
        campaign_id=campaign_id,
        limit=limit,
    )
    return ContentList(items=[ContentRead.model_validate(a) for a in items])


@router.get("/{content_id}", response_model=ContentDetail)
async def get_content(content_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> ContentDetail:
    return await _detail(session, await service.get_content(session, ctx.workspace_id, content_id))


@router.patch("/{content_id}", response_model=ContentDetail)
async def edit_content(
    content_id: uuid.UUID,
    data: ContentPatch,
    session: SessionDep,
    ctx: Annotated[WorkspaceCtx, Depends(require_role(CAN_EDIT_CONTENT))],
) -> ContentDetail:
    asset = await service.edit(session, ctx.workspace_id, ctx.user, content_id, data, role=ctx.role)
    return await _detail(session, asset)


@router.delete("/{content_id}", status_code=204)
async def delete_content(content_id: uuid.UUID, session: SessionDep, ctx: Remover) -> Response:
    """Delete a post that isn't published yet (owners and editors).
    409 already_published for a post that went out."""
    await service.delete_content(session, ctx.workspace_id, ctx.user, content_id)
    return Response(status_code=204)


@router.post("/{content_id}/revise", response_model=JobRef, status_code=202)
async def revise_with_ai(
    content_id: uuid.UUID, session: SessionDep, ctx: Editor, data: ReviseIn | None = None
) -> JobRef:
    """Rewrite a sent-back draft from the reviewer's comment (an agent run). The result is
    saved as a new version and stays a draft until the editor sends it for review."""
    run = await service.request_revision(
        session, ctx.workspace_id, ctx.user, content_id, data.note if data else None
    )
    return JobRef(job_id=run.id, run_id=run.id)


@router.post("/{content_id}/images/regenerate", response_model=ContentDetail, status_code=202)
async def regenerate_images(
    content_id: uuid.UUID,
    session: SessionDep,
    ctx: Editor,
    data: RegenerateImagesIn | None = None,
) -> ContentDetail:
    """Make new image(s) for the post in the background, following the team's notes
    when given; `image_pending` is true until they're ready (poll the post)."""
    data = data or RegenerateImagesIn()
    asset = await service.request_images(
        session, ctx.workspace_id, ctx.user, content_id, data.slot, data.feedback, data.mode
    )
    return await _detail(session, asset)


@router.post("/{content_id}/images/{image_id}/restore", response_model=ContentDetail)
async def restore_image(
    content_id: uuid.UUID,
    image_id: str,
    session: SessionDep,
    ctx: Editor,
) -> ContentDetail:
    """Bring back an earlier version of one of the post's images."""
    asset = await service.restore_image(session, ctx.workspace_id, ctx.user, content_id, image_id)
    return await _detail(session, asset)


@router.post("/{content_id}/posted", response_model=ContentDetail)
async def mark_posted(
    content_id: uuid.UUID,
    session: SessionDep,
    ctx: Poster,
    data: MarkPostedIn | None = None,
) -> ContentDetail:
    """Hand-off: the post was shared from a phone; mark it published (with its link)."""
    asset = await service.mark_posted(
        session, ctx.workspace_id, ctx.user, content_id, data.url if data else None
    )
    return await _detail(session, asset)


@router.post("/{content_id}/{action}", response_model=ContentDetail)
async def content_action(
    content_id: uuid.UUID,
    action: str,
    session: SessionDep,
    ctx: Ctx,
    data: ReviewIn | None = None,
) -> ContentDetail:
    """submit | approve | request-changes (scheduling arrives in Phase 6)."""
    asset = await service.transition(
        session,
        ctx.workspace_id,
        ctx.user,
        ctx.role,
        content_id,
        action,
        data.comment if data else None,
    )
    return await _detail(session, asset)
