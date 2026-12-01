"""Routers only parse input and call the service (module pattern from the plan)."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.pagination import Page
from app.modules.brands import service
from app.modules.brands.schemas import (
    BrandCreate,
    BrandRead,
    BrandUpdate,
    GuidelinesIn,
    GuidelinesRead,
)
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
    return await service.save_guidelines(session, ctx.workspace_id, ctx.user.id, brand_id, data)
