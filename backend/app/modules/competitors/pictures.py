"""Our own copy of each competitor's profile picture. Instagram's picture links stop
working after a few days, so the logo would vanish from the page; the copy doesn't."""

import asyncio
import logging
import re
import uuid
from datetime import UTC, datetime, timedelta
from io import BytesIO

from PIL import Image, UnidentifiedImageError
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.signing import signed_url
from app.core.storage import get_store
from app.modules.brands import autofill
from app.modules.competitors.models import Competitor

log = logging.getLogger(__name__)

API = "/api/v1"
PREFIX = "competitor-pictures/"
SIZE = 160  # px: the page shows them at 40px or less
NAME = re.compile(r"^[A-Za-z0-9._]{1,30}$")  # an Instagram username
_KEY = re.compile(r"^competitor-pictures/([0-9a-f-]{36})/([A-Za-z0-9._]{1,30})\.jpg$")
ORPHAN_AFTER = timedelta(hours=6)


def picture_key(brand_id: uuid.UUID | str, username: str) -> str:
    return f"{PREFIX}{brand_id}/{username}.jpg"


def picture_link(c: Competitor) -> str | None:
    """Our copy when we have one, else Instagram's link (may have expired)."""
    m = _KEY.match(c.picture_key or "")
    if m:
        return signed_url(f"{API}/media/competitor-pictures/{m[1]}/{m[2]}")
    return c.picture_url


def _small(data: bytes) -> bytes | None:
    try:
        img = Image.open(BytesIO(data))
        img.thumbnail((SIZE, SIZE))
        out = BytesIO()
        img.convert("RGB").save(out, "JPEG", quality=85)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        return None
    return out.getvalue()


async def _save(brand_id: uuid.UUID, username: str, url: str) -> str | None:
    """Download one picture and keep it; None if it can't be read or stored."""
    if not NAME.match(username):
        return None
    try:
        data, _, _ = await autofill.safe_get(url, max_bytes=autofill.IMAGE_MAX)
    except AppError:
        return None
    small = _small(data) if data else None
    if not small:
        return None
    key = picture_key(brand_id, username)
    try:
        await get_store().put(key, small, "image/jpeg")
    except Exception:  # storage trouble: the page keeps Instagram's link
        log.info("couldn't store the picture of %s", username)
        return None
    return key


async def keep_pictures(brand_id: uuid.UUID, urls: dict[str, str | None]) -> int:
    """Copy fresh profile pictures ({username: Instagram link}) into our storage and point
    the brand's competitors at them. Returns how many were kept."""
    todo = {u: url for u, url in urls.items() if url}
    if not todo:
        return 0
    keys = await asyncio.gather(*(_save(brand_id, u, url) for u, url in todo.items()))
    saved = {u: k for u, k in zip(todo, keys, strict=True) if k}
    if saved:
        async with get_sessionmaker()() as s:
            for u, k in saved.items():
                await s.execute(
                    update(Competitor)
                    .where(Competitor.brand_id == brand_id, Competitor.key == u)
                    .values(picture_key=k, picture_url=todo[u])
                )
            await s.commit()
    return len(saved)


async def keep_pictures_quietly(brand_id: uuid.UUID, urls: dict[str, str | None]) -> None:
    """keep_pictures, but a failure never stops the work that called it."""
    try:
        await keep_pictures(brand_id, urls)
    except Exception:
        log.exception("couldn't keep competitor pictures for %s", brand_id)


async def drop_picture(key: str | None) -> None:
    if not key:
        return
    try:
        await get_store().delete(key)
    except Exception:  # already gone, or storage down: the daily purge tries again
        log.info("couldn't delete %s", key)


async def drop_orphan_pictures(session: AsyncSession) -> int:
    """Delete stored pictures no competitor points at (a deleted brand or competitor)."""
    try:
        files = await get_store().listing(PREFIX)
    except Exception:  # storage down: try again tomorrow
        log.info("couldn't list competitor profile pictures")
        return 0
    used = set(
        (
            await session.scalars(
                select(Competitor.picture_key).where(Competitor.picture_key.is_not(None))
            )
        ).all()
    )
    cutoff = datetime.now(UTC) - ORPHAN_AFTER
    orphans = [k for k, at in files if k not in used and at < cutoff]
    for k in orphans:
        await drop_picture(k)
    return len(orphans)
