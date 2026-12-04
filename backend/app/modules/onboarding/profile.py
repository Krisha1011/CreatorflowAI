"""Saving a confirmed onboarding draft: brand, guidelines version, logo, product photos."""

import re
import uuid
from typing import Any

from pydantic import HttpUrl, TypeAdapter, ValidationError

from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.modules.brands import autofill
from app.modules.brands.schemas import (
    Audience,
    BrandUpdate,
    BrandVisual,
    GuidelinesIn,
    Voice,
)
from app.modules.brands.service import get_brand, latest_guidelines, save_guidelines, update_brand
from app.modules.media.service import upload_asset
from app.modules.onboarding.schemas import DraftProfile

MAX_PRODUCT_PHOTOS = 8
_URL = TypeAdapter(HttpUrl)


def clean_website(raw: str | None) -> HttpUrl | None:
    if not raw or not raw.strip():
        return None
    url = raw.strip()
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    try:
        return _URL.validate_python(url)
    except ValidationError:
        return None


async def _image(url: str) -> bytes | None:
    try:
        data, _, _ = await autofill.safe_get(url, max_bytes=autofill.IMAGE_MAX)
    except AppError:
        return None
    return data


async def save_profile(
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID,
    draft: dict[str, Any],
    products: list[dict[str, str]],
) -> dict[str, Any]:
    d = DraftProfile.model_validate(draft)
    async with get_sessionmaker()() as s:
        brand = await get_brand(s, workspace_id, brand_id)
        try:
            visual = BrandVisual.model_validate(brand.visual or {})
        except ValidationError:
            visual = BrandVisual()
        visual = visual.model_copy(update={"colors": d.colors[:4], "handle": d.handle})
        await update_brand(
            s,
            workspace_id,
            user_id,
            brand_id,
            BrandUpdate(
                name=d.name,
                description=d.description,
                industry=d.industry,
                website=clean_website(d.website),
                primary_platform=d.primary_platform,
                visual=visual,
            ),
        )
        try:
            platforms = (await latest_guidelines(s, workspace_id, brand_id)).platforms
        except AppError:
            platforms = []
        g = await save_guidelines(
            s,
            workspace_id,
            user_id,
            brand_id,
            GuidelinesIn(
                voice=Voice(tone=d.voice_tone, traits=d.voice_traits),
                audience=Audience(segments=d.audience, pain_points=d.pain_points),
                words_to_use=d.words_to_use,
                words_to_avoid=d.words_to_avoid,
                claims_to_avoid=d.claims_to_avoid,
                platforms=platforms or [d.primary_platform],
                cta_style=d.cta_style,
                emoji_policy=d.emoji_policy,
                hashtag_policy=d.hashtag_policy,
                notes=d.notes,
            ),
        )

    logo = False
    if d.logo_url and (data := await _image(d.logo_url)):
        async with get_sessionmaker()() as s:
            try:
                await upload_asset(
                    s,
                    workspace_id=workspace_id,
                    user_id=user_id,
                    brand_id=brand_id,
                    kind="logo",
                    name="Logo",
                    data=data,
                )
                logo = True
            except AppError:
                pass

    saved = 0
    for p in products[:MAX_PRODUCT_PHOTOS]:
        data = await _image(p["image_url"])
        if not data:
            continue
        async with get_sessionmaker()() as s:
            try:
                await upload_asset(
                    s,
                    workspace_id=workspace_id,
                    user_id=user_id,
                    brand_id=brand_id,
                    kind="product",
                    name=p["name"][:120],
                    data=data,
                )
                saved += 1
            except AppError:
                pass
    return {"version": g.version, "logo": logo, "products": saved}
