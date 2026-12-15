import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile
from sqlalchemy import select

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.signing import verify
from app.core.storage import get_store
from app.modules.brands.models import BrandAsset
from app.modules.competitors import pictures
from app.modules.competitors.models import ContentIdea
from app.modules.content.models import ContentAsset
from app.modules.media import service
from app.modules.media.schemas import AssetKind, BrandAssetList, BrandAssetPatch, BrandAssetRead
from app.modules.workspaces.models import OWNER_ONLY

router = APIRouter(tags=["media"])

BrandAdmin = Annotated[
    WorkspaceCtx,
    Depends(require_role(OWNER_ONLY, "Only the workspace owner can change brand images")),
]
API = "/api/v1"
NOT_FOUND = AppError(404, "not_found", "Image not found")


@router.get("/brands/{brand_id}/assets", response_model=BrandAssetList)
async def list_assets(brand_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> BrandAssetList:
    """The logo and product photos (everyone reads them; the Studio lists products)."""
    rows = await service.list_assets(session, ctx.workspace_id, brand_id)
    return BrandAssetList(items=[BrandAssetRead.model_validate(a) for a in rows])


@router.post("/brands/{brand_id}/assets", response_model=BrandAssetRead, status_code=201)
async def upload_asset(
    brand_id: uuid.UUID,
    session: SessionDep,
    ctx: BrandAdmin,
    file: Annotated[UploadFile, File()],
    kind: Annotated[AssetKind, Form()],
    name: Annotated[str, Form(max_length=120)] = "",
) -> BrandAssetRead:
    """Upload the logo (replaces the old one) or a real product photo with its name."""
    limit = get_settings().image_max_bytes
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise AppError(413, "file_too_large", "Images must be 10 MB or smaller")
    asset = await service.upload_asset(
        session,
        workspace_id=ctx.workspace_id,
        user_id=ctx.user.id,
        brand_id=brand_id,
        kind=kind,
        name=name,
        data=data,
    )
    if kind == "product":
        from app.modules.onboarding.proposals import start_update

        await start_update(
            session,
            workspace_id=ctx.workspace_id,
            brand_id=brand_id,
            user_id=ctx.user.id,
            source="product_photo",
            source_ref=asset.name,
            extra={"asset_id": str(asset.id)},
        )
    return BrandAssetRead.model_validate(asset)


@router.patch("/brand-assets/{asset_id}", response_model=BrandAssetRead)
async def rename_asset(
    asset_id: uuid.UUID, data: BrandAssetPatch, session: SessionDep, ctx: BrandAdmin
) -> BrandAssetRead:
    asset = await service.rename_asset(session, ctx.workspace_id, ctx.user.id, asset_id, data.name)
    return BrandAssetRead.model_validate(asset)


@router.delete("/brand-assets/{asset_id}", status_code=204)
async def delete_asset(asset_id: uuid.UUID, session: SessionDep, ctx: BrandAdmin) -> Response:
    await service.delete_asset(session, ctx.workspace_id, ctx.user.id, asset_id)
    return Response(status_code=204)


def _checked(path: str, exp: int, sig: str) -> None:
    if not verify(path, exp, sig):
        raise AppError(403, "link_expired", "This image link has expired; reload the page")


def _file(data: bytes, mime: str) -> Response:
    return Response(
        content=data,
        media_type=mime,
        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/media/brand-assets/{asset_id}/{variant}", include_in_schema=False)
async def brand_asset_file(
    asset_id: uuid.UUID,
    variant: str,
    session: SessionDep,
    exp: Annotated[int, Query()],
    sig: Annotated[str, Query(max_length=64)],
) -> Response:
    """Signed link (no login header): the signature proves the app handed it out."""
    _checked(f"{API}/media/brand-assets/{asset_id}/{variant}", exp, sig)
    asset = await session.get(BrandAsset, asset_id)
    if not asset or variant not in ("full", "thumb"):
        raise NOT_FOUND
    key = asset.storage_key if variant == "full" else asset.thumb_key
    return _file(await get_store().get(key), asset.mime_type)


@router.get("/media/posts/{content_id}/{image_id}", include_in_schema=False)
async def post_image_file(
    content_id: uuid.UUID,
    image_id: str,
    session: SessionDep,
    exp: Annotated[int, Query()],
    sig: Annotated[str, Query(max_length=64)],
) -> Response:
    _checked(f"{API}/media/posts/{content_id}/{image_id}", exp, sig)
    asset = await session.scalar(select(ContentAsset).where(ContentAsset.id == content_id))
    image = next(
        (
            v
            for i in (asset.images if asset else [])
            for v in (i, *(i.get("previous") or []))
            if v.get("id") == image_id
        ),
        None,
    )
    if not image:
        raise NOT_FOUND
    return _file(await get_store().get(image["key"]), "image/jpeg")


@router.get("/media/ideas/{idea_id}", include_in_schema=False)
async def idea_picture_file(
    idea_id: uuid.UUID,
    session: SessionDep,
    exp: Annotated[int, Query()],
    sig: Annotated[str, Query(max_length=64)],
) -> Response:
    """The picture drawn for a post idea (signed link, like the others)."""
    _checked(f"{API}/media/ideas/{idea_id}", exp, sig)
    idea = await session.get(ContentIdea, idea_id)
    if not idea or not idea.picture_key:
        raise NOT_FOUND
    try:
        data = await get_store().get(idea.picture_key)
    except Exception as exc:  # gone with a newer analysis
        raise NOT_FOUND from exc
    return _file(data, "image/jpeg")


@router.get("/media/competitor-posts/{brand_id}/{name}", include_in_schema=False)
async def competitor_post_file(
    brand_id: uuid.UUID,
    name: str,
    exp: Annotated[int, Query()],
    sig: Annotated[str, Query(max_length=64)],
) -> Response:
    """Our small copy of a competitor post's picture (signed link, like the others)."""
    _checked(f"{API}/media/competitor-posts/{brand_id}/{name}", exp, sig)
    if not name.replace("-", "").replace("_", "").isalnum() or len(name) > 40:
        raise NOT_FOUND
    try:
        data = await get_store().get(f"competitors/{brand_id}/{name}.jpg")
    except Exception as exc:  # deleted after 30 days
        raise NOT_FOUND from exc
    return _file(data, "image/jpeg")


@router.get("/media/competitor-pictures/{brand_id}/{username}", include_in_schema=False)
async def competitor_picture_file(
    brand_id: uuid.UUID,
    username: str,
    exp: Annotated[int, Query()],
    sig: Annotated[str, Query(max_length=64)],
) -> Response:
    """Our copy of a competitor's profile picture (signed link, like the others)."""
    _checked(f"{API}/media/competitor-pictures/{brand_id}/{username}", exp, sig)
    if not pictures.NAME.match(username):
        raise NOT_FOUND
    try:
        data = await get_store().get(pictures.picture_key(brand_id, username))
    except Exception as exc:  # the competitor was removed
        raise NOT_FOUND from exc
    return _file(data, "image/jpeg")
