"""Tools for the onboarding and brand_update agents (allowlisted per node in tools.py).

Tokens never leave this module: the Instagram token is decrypted here, used for one
read and dropped. Fetched images are shrunk before the model sees them.
"""

import uuid
from io import BytesIO
from typing import Any

from PIL import Image, UnidentifiedImageError
from sqlalchemy import select

from app.ai.agents.tools import check
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.storage import get_store
from app.modules.brands import autofill
from app.modules.brands.models import Brand, BrandAsset
from app.modules.brands.schemas import GuidelinesIn, GuidelinesRead
from app.modules.brands.service import save_guidelines
from app.modules.integrations import instagram
from app.modules.integrations.service import flag_if_refused, get_account, usable_token
from app.modules.knowledge.models import KnowledgeChunk, KnowledgeDocument

LOOK_SIZE = 768  # px, longest side: enough to see a product, cheap in tokens
DOC_TEXT_MAX = 8000


async def instagram_connected(node: str, workspace_id: uuid.UUID) -> bool:
    check(node, "instagram_connected")
    async with get_sessionmaker()() as s:
        return await get_account(s, workspace_id, "instagram") is not None


async def instagram_feed(node: str, workspace_id: uuid.UUID) -> dict[str, Any] | None:
    """Bio, profile picture and the last 15 posts, or None when not connected.
    Raises instagram.GraphError when Meta refuses."""
    check(node, "instagram_feed")
    async with get_sessionmaker()() as s:
        acc = await get_account(s, workspace_id, "instagram")
        token = await usable_token(s, acc) if acc else None
        if not acc or not token:
            return None
        try:
            return await instagram.profile_for_brand(acc.external_id, token)
        except instagram.GraphError as exc:
            await flag_if_refused(s, workspace_id, exc)  # Settings then offers "Reconnect"
            raise


async def read_website(node: str, url: str) -> autofill.Found:
    """One page plus its About page, through the SSRF-safe fetcher. Raises AppError."""
    check(node, "read_website")
    found = autofill.Found()
    await autofill.read_website(url, found)
    return found


def shrink(data: bytes) -> bytes | None:
    """A JPEG no larger than LOOK_SIZE, or None if it isn't an image."""
    try:
        img = Image.open(BytesIO(data))
        img.thumbnail((LOOK_SIZE, LOOK_SIZE))
        out = BytesIO()
        img.convert("RGB").save(out, "JPEG", quality=80)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        return None
    return out.getvalue()


async def fetch_image(node: str, url: str) -> bytes | None:
    """A public image (an Instagram photo, a logo), or None if it can't be read."""
    check(node, "fetch_image")
    try:
        data, _, _ = await autofill.safe_get(url, max_bytes=autofill.IMAGE_MAX)
    except AppError:
        return None
    return data


async def current_brand_name(node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID) -> str:
    """The brand's name as it is now (sign-up names the first brand after the workspace)."""
    check(node, "current_brand_name")
    async with get_sessionmaker()() as s:
        name = await s.scalar(
            select(Brand.name).where(Brand.id == brand_id, Brand.workspace_id == workspace_id)
        )
    return (name or "").strip()


async def save_brand_profile(
    node: str,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID,
    draft: dict[str, Any],
    products: list[dict[str, str]],
) -> dict[str, Any]:
    """The owner confirmed: brand, a new guidelines version, the logo, product photos."""
    check(node, "save_brand_profile")
    from app.modules.onboarding.profile import save_profile

    return await save_profile(
        workspace_id=workspace_id,
        brand_id=brand_id,
        user_id=user_id,
        draft=draft,
        products=products,
    )


async def save_guidelines_version(
    node: str,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID,
    data: GuidelinesIn,
) -> GuidelinesRead:
    check(node, "save_guidelines_version")
    async with get_sessionmaker()() as s:
        return await save_guidelines(s, workspace_id, user_id, brand_id, data)


async def brand_material(
    node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID, request: dict[str, Any]
) -> tuple[str, list[tuple[bytes, str]], str]:
    """What a brand_update run compares with the guidelines: (text, images, label)."""
    check(node, "brand_material")
    source = request.get("source")
    async with get_sessionmaker()() as s:
        if source == "document" and request.get("document_id"):
            doc_id = uuid.UUID(request["document_id"])
            doc = await s.scalar(
                select(KnowledgeDocument).where(
                    KnowledgeDocument.id == doc_id, KnowledgeDocument.workspace_id == workspace_id
                )
            )
            if not doc:
                return "", [], ""
            chunks = await s.scalars(
                select(KnowledgeChunk.text)
                .where(KnowledgeChunk.document_id == doc_id)
                .order_by(KnowledgeChunk.chunk_index)
            )
            text = "\n".join(chunks)[:DOC_TEXT_MAX]
            return text, [], f"the document “{doc.filename}”"
        if source == "product_photo" and request.get("asset_id"):
            asset = await s.scalar(
                select(BrandAsset).where(
                    BrandAsset.id == uuid.UUID(request["asset_id"]),
                    BrandAsset.workspace_id == workspace_id,
                    BrandAsset.brand_id == brand_id,
                )
            )
            if not asset:
                return "", [], ""
            data = await get_store().get(asset.thumb_key)
            return (
                f"A new product photo named “{asset.name}”.",
                [(data, asset.mime_type)],
                f"the product photo “{asset.name}”",
            )
    if source == "manual_edit":
        changes = request.get("changes") or {}
        lines = [f"- {k}: {v.get('from')!r} → {v.get('to')!r}" for k, v in changes.items()]
        return "The owner changed these fields by hand:\n" + "\n".join(lines), [], "your edit"
    return "", [], ""


async def store_proposals(
    node: str,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    source: str,
    source_ref: str | None,
    items: list[dict[str, Any]],
) -> int:
    check(node, "store_proposals")
    from app.modules.onboarding.proposals import store

    async with get_sessionmaker()() as s:
        return await store(s, workspace_id, brand_id, source, source_ref, items)
