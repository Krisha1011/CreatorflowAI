import re
import uuid
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Header, Query, Response, UploadFile
from fastapi.responses import StreamingResponse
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
from app.modules.reels.models import VideoProject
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


_REEL_NAME = re.compile(
    r"^(preview|thumb|output|cover|music|voice|photo)-([a-f0-9]{1,12})(?:-(\d{1,2}))?$"
)
VIDEO_CHUNK = 2 * 1024 * 1024  # at most this much per range answer


def _reel_key(p: VideoProject, name: str) -> tuple[str, str] | None:
    """A reel file's storage key and type, from its link name."""
    m = _REEL_NAME.match(name)
    if not m:
        return None
    kind, ident, n = m.groups()
    if kind == "output":
        return (p.output_key, "video/mp4") if p.output_key else None
    if kind == "cover":
        return (p.cover_key, "image/jpeg") if p.cover_key else None
    if p.raw_deleted_at is not None:
        return None
    if kind == "music":
        song = p.music or {}
        found = song.get("id") == ident
        return (song["key"], song.get("mime") or "audio/mpeg") if found else None
    if kind == "voice":
        voice = next((v for v in p.voices or [] if v.get("id") == ident), None)
        return (voice["key"], "audio/mp4") if voice else None
    if kind == "photo":  # an AI reel's product photo, as a small picture
        photos = (p.plan or {}).get("photos") or []
        photo = next((ph for ph in photos if ph.get("id") == ident), None)
        return (photo["thumb"], "image/jpeg") if photo and photo.get("thumb") else None
    clip = next((c for c in p.clips or [] if c.get("id") == ident), None)
    if not clip:
        return None
    if kind == "preview":
        return (clip["preview_key"], "video/mp4") if clip.get("preview_key") else None
    if n is None or int(n) >= int(clip.get("thumbs") or 0):
        return None
    return f"reels/{p.workspace_id}/{p.id}/thumb-{ident}-{int(n)}.jpg", "image/jpeg"


def _byte_range(header: str | None, size: int) -> tuple[int, int] | None:
    """'bytes=START-END' -> (start, end) inclusive, capped to VIDEO_CHUNK; None = whole."""
    if not header or not header.startswith("bytes="):
        return None
    first = header[6:].split(",")[0].strip()
    a, _, b = first.partition("-")
    try:
        if a:
            start = int(a)
            end = int(b) if b else size - 1
        else:  # the last N bytes
            start, end = max(0, size - int(b)), size - 1
    except ValueError:
        return None
    if start >= size or end < start:
        raise AppError(416, "bad_range", "Requested range not satisfiable")
    return start, min(end, size - 1, start + VIDEO_CHUNK - 1)


@router.get("/media/reels/{reel_id}/{name}", include_in_schema=False)
async def reel_file(
    reel_id: uuid.UUID,
    name: str,
    session: SessionDep,
    exp: Annotated[int, Query()],
    sig: Annotated[str, Query(max_length=64)],
    range_: Annotated[str | None, Header(alias="Range")] = None,
) -> Response:
    """A reel's preview copy, thumbnail, finished MP4 or cover (signed link). Videos are
    sent in parts (HTTP Range), so players can jump around and Instagram can fetch it."""
    _checked(f"{API}/media/reels/{reel_id}/{name}", exp, sig)
    p = await session.get(VideoProject, reel_id)
    found = _reel_key(p, name) if p and p.deleted_at is None else None
    if not found:
        raise NOT_FOUND
    key, mime = found
    store = get_store()
    if mime == "image/jpeg":
        return _file(await store.get(key), mime)
    try:
        size = await store.size(key)
    except Exception as exc:
        raise NOT_FOUND from exc
    headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
    }
    rng = _byte_range(range_, size)
    if rng is None:
        # The whole file, read from storage piece by piece (never whole in memory).
        async def pieces() -> AsyncIterator[bytes]:
            for start in range(0, size, VIDEO_CHUNK):
                yield await store.get_range(key, start, min(size, start + VIDEO_CHUNK) - 1)

        return StreamingResponse(
            pieces(), media_type=mime, headers={**headers, "Content-Length": str(size)}
        )
    data = await store.get_range(key, rng[0], rng[1])
    return Response(
        content=data,
        status_code=206,
        media_type=mime,
        headers={**headers, "Content-Range": f"bytes {rng[0]}-{rng[0] + len(data) - 1}/{size}"},
    )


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
