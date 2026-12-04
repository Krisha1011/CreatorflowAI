"""Routers only parse input and call the service (module pattern from the plan)."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.pagination import Page
from app.modules.brands import autofill, service
from app.modules.brands.schemas import (
    AutofillIn,
    BrandCreate,
    BrandRead,
    BrandSuggestion,
    BrandUpdate,
    GuidelinesIn,
    GuidelinesRead,
    LogoFromUrl,
)
from app.modules.media import service as media
from app.modules.media.schemas import BrandAssetRead
from app.modules.workspaces.models import OWNER_ONLY

router = APIRouter(prefix="/brands", tags=["brands"])

# Brand profile and guidelines are the owner's policy: editors and reviewers read them.
BrandAdmin = Annotated[
    WorkspaceCtx,
    Depends(require_role(OWNER_ONLY, "Only the workspace owner can change the brand")),
]
Owner = Annotated[WorkspaceCtx, Depends(require_role(OWNER_ONLY, "Only owners can delete brands"))]


@router.get("", response_model=Page[BrandRead])
async def list_brands(
    session: SessionDep,
    ctx: Ctx,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: str | None = None,
) -> Page[BrandRead]:
    return await service.list_brands(session, ctx.workspace_id, limit, cursor)


@router.post("", response_model=BrandRead, status_code=201)
async def create_brand(data: BrandCreate, session: SessionDep, ctx: BrandAdmin) -> BrandRead:
    return BrandRead.model_validate(
        await service.create_brand(session, ctx.workspace_id, ctx.user.id, data)
    )


@router.get("/{brand_id}", response_model=BrandRead)
async def get_brand(brand_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> BrandRead:
    return BrandRead.model_validate(await service.get_brand(session, ctx.workspace_id, brand_id))


@router.put("/{brand_id}", response_model=BrandRead)
async def update_brand(
    brand_id: uuid.UUID, data: BrandUpdate, session: SessionDep, ctx: BrandAdmin
) -> BrandRead:
    return BrandRead.model_validate(
        await service.update_brand(session, ctx.workspace_id, ctx.user.id, brand_id, data)
    )


@router.delete("/{brand_id}", status_code=204)
async def delete_brand(brand_id: uuid.UUID, session: SessionDep, ctx: Owner) -> Response:
    await service.delete_brand(session, ctx.workspace_id, ctx.user.id, brand_id)
    return Response(status_code=204)


@router.get("/{brand_id}/guidelines", response_model=GuidelinesRead)
async def get_guidelines(brand_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> GuidelinesRead:
    return await service.latest_guidelines(session, ctx.workspace_id, brand_id)


@router.put("/{brand_id}/guidelines", response_model=GuidelinesRead)
async def save_guidelines(
    brand_id: uuid.UUID, data: GuidelinesIn, session: SessionDep, ctx: BrandAdmin
) -> GuidelinesRead:
    before = (await service.latest_guidelines(session, ctx.workspace_id, brand_id)).model_dump(
        include=set(GuidelinesIn.model_fields)
    )
    saved = await service.save_guidelines(session, ctx.workspace_id, ctx.user.id, brand_id, data)
    after = data.model_dump()
    changes = {
        k: {"from": before.get(k), "to": after[k]}
        for k in after
        if k != "platforms" and before.get(k) != after[k]
    }
    if changes:
        from app.modules.onboarding.proposals import start_update

        await start_update(
            session,
            workspace_id=ctx.workspace_id,
            brand_id=brand_id,
            user_id=ctx.user.id,
            source="manual_edit",
            source_ref="your edit",
            extra={"changes": changes},
        )
    return saved


@router.post("/{brand_id}/autofill", response_model=BrandSuggestion)
async def autofill_brand(
    brand_id: uuid.UUID, data: AutofillIn, session: SessionDep, ctx: BrandAdmin
) -> BrandSuggestion:
    """Read the website / connected Instagram / a short description and suggest a
    profile. Saves nothing: the owner confirms it first."""
    await service.get_brand(session, ctx.workspace_id, brand_id)
    found = await autofill.suggest(
        ctx.workspace_id,
        website=data.website,
        use_instagram=data.use_instagram,
        about=data.about,
    )
    return BrandSuggestion(**found)


@router.post("/{brand_id}/autofill/logo", response_model=BrandAssetRead, status_code=201)
async def logo_from_url(
    brand_id: uuid.UUID, data: LogoFromUrl, session: SessionDep, ctx: BrandAdmin
) -> BrandAssetRead:
    """Save the logo the auto-fill found (same checks as an upload)."""
    body, _, _ = await autofill.safe_get(data.url, max_bytes=autofill.IMAGE_MAX)
    asset = await media.upload_asset(
        session,
        workspace_id=ctx.workspace_id,
        user_id=ctx.user.id,
        brand_id=brand_id,
        kind="logo",
        name="",
        data=body,
    )
    return BrandAssetRead.model_validate(asset)
