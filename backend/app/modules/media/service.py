"""Brand assets (logo, product photos) and the files behind post images."""

import logging
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.images.compose import BadImage, clean_upload
from app.core.audit import audit
from app.core.errors import AppError
from app.core.storage import get_store
from app.modules.brands.models import BrandAsset
from app.modules.brands.service import get_brand

MAX_PRODUCTS = 300  # a big catalog: products are added in bulk
log = logging.getLogger(__name__)


async def list_assets(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> list[BrandAsset]:
    await get_brand(session, workspace_id, brand_id)
    rows = await session.scalars(
        select(BrandAsset)
        .where(BrandAsset.workspace_id == workspace_id, BrandAsset.brand_id == brand_id)
        .order_by(BrandAsset.kind, BrandAsset.created_at)
    )
    return list(rows.all())


async def get_asset(
    session: AsyncSession, workspace_id: uuid.UUID, asset_id: uuid.UUID
) -> BrandAsset:
    asset = await session.scalar(
        select(BrandAsset).where(BrandAsset.id == asset_id, BrandAsset.workspace_id == workspace_id)
    )
    if not asset:
        raise AppError(404, "not_found", "Image not found")
    return asset


async def _remove_files(asset: BrandAsset) -> None:
    store = get_store()
    for key in (asset.storage_key, asset.thumb_key):
        try:
            await store.delete(key)
        except Exception:  # a missing file must not block the delete
            log.warning("could not delete a stored image", extra={"key": key})


async def upload_asset(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    brand_id: uuid.UUID,
    kind: str,
    name: str,
    data: bytes,
) -> BrandAsset:
    await get_brand(session, workspace_id, brand_id)
    name = name.strip()
    if kind == "product" and not name:
        raise AppError(422, "validation_error", "Name the product this photo shows")
    existing = await list_assets(session, workspace_id, brand_id)
    if kind == "product" and sum(a.kind == "product" for a in existing) >= MAX_PRODUCTS:
        raise AppError(409, "too_many", f"A brand can have up to {MAX_PRODUCTS} product photos")
    try:
        img = clean_upload(data)
    except BadImage as exc:
        raise AppError(415, "unsupported_file", str(exc)) from exc
    asset_id = uuid.uuid4()
    ext = "png" if img.mime == "image/png" else "jpg"
    base = f"brands/{workspace_id}/{brand_id}/{asset_id}"
    store = get_store()
    await store.put(f"{base}.{ext}", img.data, img.mime)
    await store.put(f"{base}_thumb.{ext}", img.thumb, img.mime)
    if kind == "logo":  # one logo per brand: a new upload replaces it
        for old in (a for a in existing if a.kind == "logo"):
            await _remove_files(old)
            await session.delete(old)
    asset = BrandAsset(
        id=asset_id,
        workspace_id=workspace_id,
        brand_id=brand_id,
        kind=kind,
        name=name if kind == "product" else "Logo",
        storage_key=f"{base}.{ext}",
        thumb_key=f"{base}_thumb.{ext}",
        mime_type=img.mime,
        width=img.width,
        height=img.height,
        size_bytes=len(img.data),
        created_by=user_id,
    )
    session.add(asset)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="upload",
        entity="brand_asset",
        entity_id=asset_id,
        diff={"kind": kind, "name": asset.name},
    )
    await session.commit()
    await session.refresh(asset)
    return asset


async def rename_asset(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    asset_id: uuid.UUID,
    name: str,
) -> BrandAsset:
    asset = await get_asset(session, workspace_id, asset_id)
    if asset.kind != "product":
        raise AppError(409, "invalid_operation", "Only product photos have names")
    asset.name = name.strip()
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="update",
        entity="brand_asset",
        entity_id=asset.id,
        diff={"name": asset.name},
    )
    await session.commit()
    await session.refresh(asset)
    return asset


async def delete_asset(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, asset_id: uuid.UUID
) -> None:
    asset = await get_asset(session, workspace_id, asset_id)
    await _remove_files(asset)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="delete",
        entity="brand_asset",
        entity_id=asset.id,
        diff={"kind": asset.kind, "name": asset.name},
    )
    await session.delete(asset)
    await session.commit()
