"""Tools for the competitor insights agent and the writer's originality check (allowlisted
per node in tools.py). Other accounts are only read through Meta's Business Discovery; the
token is decrypted here and never leaves this module.
"""

import asyncio
import logging
import re
import uuid
from collections import Counter
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import delete, select

from app.ai.agents.context import RunFailed
from app.ai.agents.tools import check
from app.ai.guardrails.originality import Originals
from app.core.db import get_sessionmaker
from app.core.storage import get_store
from app.modules.brands import autofill
from app.modules.brands.models import BrandAsset
from app.modules.competitors import pictures
from app.modules.competitors.insight_service import originals
from app.modules.competitors.models import (
    Competitor,
    CompetitorPost,
    CompetitorReport,
    ContentIdea,
)
from app.modules.integrations import crypto, instagram
from app.modules.integrations.service import get_account
from app.modules.notifications.service import member_ids, notify
from app.modules.workspaces.models import CAN_EDIT, Workspace

log = logging.getLogger(__name__)


async def insight_context(
    node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> dict[str, Any]:
    """The competitors we follow (Instagram ones), our account, our products, timezone and
    the market we compare in."""
    check(node, "insight_context")
    async with get_sessionmaker()() as s:
        acc = await get_account(s, workspace_id, "instagram")
        if acc is None:
            raise RunFailed("Connect Instagram in Settings first, so posts can be read.")
        rows = (
            await s.scalars(
                select(Competitor).where(
                    Competitor.brand_id == brand_id,
                    Competitor.status == "tracked",
                    Competitor.username.is_not(None),
                )
            )
        ).all()
        products = (
            await s.execute(
                select(BrandAsset.id, BrandAsset.name).where(
                    BrandAsset.brand_id == brand_id, BrandAsset.kind == "product"
                )
            )
        ).all()
        ws = await s.get(Workspace, workspace_id)
    if not rows:
        raise RunFailed("Follow at least one competitor with an Instagram account first.")
    markets = Counter(c.market for c in rows if c.market and c.market != "Anywhere")
    return {
        "own": str(acc.username).lower(),
        "competitors": [
            {"id": str(c.id), "username": c.username, "name": c.name or c.username} for c in rows
        ],
        "products": [{"id": str(i), "name": n} for i, n in products if n][:12],
        "timezone": (ws.timezone if ws else None) or "UTC",
        "market": markets.most_common(1)[0][0] if markets else "",
    }


async def account_posts(node: str, workspace_id: uuid.UUID, username: str) -> dict[str, Any] | None:
    """An account's profile and last 25 posts, or None if it can't be read."""
    check(node, "account_posts")
    async with get_sessionmaker()() as s:
        acc = await get_account(s, workspace_id, "instagram")
    token = crypto.decrypt(acc.token_enc) if acc else None
    if acc is None or not token:
        raise RunFailed("Connect Instagram in Settings first, so posts can be read.")
    try:
        return await instagram.business_discovery(
            acc.external_id, token, username, posts=instagram.ANALYSIS_POSTS
        )
    except instagram.GraphError as exc:
        raise RunFailed(str(exc)) from exc


async def keep_pictures(node: str, brand_id: uuid.UUID, urls: dict[str, str | None]) -> None:
    """Copy the competitors' fresh profile pictures into our storage (links expire)."""
    check(node, "keep_pictures")
    await pictures.keep_pictures_quietly(brand_id, urls)


# Google's grounding links point at a redirect that stops working after a few days.
REDIRECT_HOSTS = ("vertexaisearch.cloud.google.com",)


async def resolve_links(node: str, urls: list[str]) -> dict[str, str]:
    """Each Google redirect link -> the page it leads to (others are kept as they are)."""
    check(node, "resolve_links")
    todo = list(dict.fromkeys(u for u in urls if (urlsplit(u).hostname or "") in REDIRECT_HOSTS))[
        :MAX_LINKS
    ]
    finals = await asyncio.gather(*(autofill.final_url(u) for u in todo))
    return {u: f for u, f in zip(todo, finals, strict=True) if f}


MAX_LINKS = 20
THUMB_PREFIX = "competitors/"


def thumb_key(brand_id: uuid.UUID | str, media_id: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9_-]", "", media_id)[:40] or "post"
    return f"{THUMB_PREFIX}{brand_id}/{safe}.jpg"


async def save_thumbnail(node: str, brand_id: uuid.UUID, media_id: str, data: bytes) -> str | None:
    """Keep a small copy of a competitor post's picture; its Instagram link expires."""
    check(node, "save_thumbnail")
    key = thumb_key(brand_id, media_id)
    try:
        await get_store().put(key, data, "image/jpeg")
    except Exception:  # storage trouble: the page shows the post without its picture
        return None
    return key


async def kept_thumbnail(node: str, brand_id: uuid.UUID, media_id: str) -> tuple[bytes, str] | None:
    """The copy of a post's picture kept by an earlier analysis, if there is one: used when
    Instagram won't hand the picture over this time, so a passing hiccup never wipes it."""
    check(node, "kept_thumbnail")
    key = thumb_key(brand_id, media_id)
    try:
        return await get_store().get(key), key
    except Exception:  # never kept, or storage down
        return None


async def drop_thumbnails(keys: list[str]) -> None:
    store = get_store()
    for k in keys:
        try:
            await store.delete(k)
        except Exception:  # already gone, or storage down: the daily purge tries again
            log.info("couldn't delete %s", k)


async def store_insights(
    node: str,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    run_id: uuid.UUID,
    reports: list[dict[str, Any]],
    posts: list[dict[str, Any]],
    ideas: list[dict[str, Any]],
    tell_team: bool = False,
) -> int:
    """Replace the brand's reports and stored top posts, and its unused ideas, with this
    run's. Ideas already used or dismissed stay. Returns how many ideas were saved.
    `tell_team`: a weekly run nobody started, so the owners and editors get a note."""
    check(node, "store_insights")
    async with get_sessionmaker()() as s:
        old = (
            await s.scalars(
                select(CompetitorPost.thumb_key).where(
                    CompetitorPost.brand_id == brand_id, CompetitorPost.thumb_key.is_not(None)
                )
            )
        ).all()
        pictures = (
            await s.scalars(
                select(ContentIdea.picture_key).where(
                    ContentIdea.brand_id == brand_id,
                    ContentIdea.status == "new",
                    ContentIdea.picture_key.is_not(None),
                )
            )
        ).all()
        await s.execute(delete(CompetitorReport).where(CompetitorReport.brand_id == brand_id))
        await s.execute(delete(CompetitorPost).where(CompetitorPost.brand_id == brand_id))
        await s.execute(
            delete(ContentIdea).where(ContentIdea.brand_id == brand_id, ContentIdea.status == "new")
        )
        for r in reports:
            s.add(
                CompetitorReport(
                    workspace_id=workspace_id,
                    brand_id=brand_id,
                    run_id=run_id,
                    competitor_id=uuid.UUID(r["competitor_id"]) if r["competitor_id"] else None,
                    username=r["username"],
                    stats=r["stats"],
                    insights=r["insights"],
                )
            )
        for p in posts:
            s.add(
                CompetitorPost(
                    workspace_id=workspace_id,
                    brand_id=brand_id,
                    competitor_id=uuid.UUID(p["competitor_id"]),
                    media_id=p["id"][:40],
                    permalink=p["permalink"][:300],
                    caption=p["caption"][:500],
                    format=p["format"],
                    likes=p["likes"],
                    comments=p["comments"],
                    posted_at=p["posted_at"],
                    relative=p["relative"],
                    thumb_key=p.get("thumb_key"),
                )
            )
        for rank, i in enumerate(ideas):
            s.add(
                ContentIdea(
                    workspace_id=workspace_id,
                    brand_id=brand_id,
                    run_id=run_id,
                    title=i["title"][:200],
                    format=i["format"],
                    hook=i["hook"][:300],
                    brief=i["brief"][:2000],
                    shots=i.get("shots") or [],
                    caption=str(i.get("caption") or "")[:400],
                    hashtags=i.get("hashtags") or [],
                    why=i["why"][:500],
                    fits_brand=str(i.get("fits_brand") or "")[:300],
                    evidence=i["evidence"],
                    product_id=uuid.UUID(i["product_id"]) if i.get("product_id") else None,
                    product_name=i.get("product_name", "")[:200],
                    look=i.get("look") or {},
                    status="new",
                    rank=rank,
                )
            )
        if tell_team and ideas:
            n = len(ideas)
            notify(
                s,
                workspace_id=workspace_id,
                user_ids=await member_ids(s, workspace_id, CAN_EDIT),
                kind="competitor_insights",
                message=(
                    f"This week's competitor check is ready: {n} post idea{'' if n == 1 else 's'} "
                    "for you"
                ),
                link="/competitors#ideas",
            )
        await s.commit()
    kept = {p.get("thumb_key") for p in posts}
    await drop_thumbnails([k for k in old if k and k not in kept])
    await drop_thumbnails([k for k in pictures if k])  # the replaced ideas' pictures
    return len(ideas)


async def draw_idea_pictures(
    node: str, *, workspace_id: uuid.UUID, brand_id: uuid.UUID, run_id: uuid.UUID
) -> tuple[int, str | None]:
    """A picture for each of this run's post ideas, drawn by the image model."""
    check(node, "draw_idea_pictures")
    from app.ai.images.creative import illustrate_ideas

    return await illustrate_ideas(
        workspace_id=workspace_id, brand_id=brand_id, run_id=run_id, node=node
    )


async def competitor_texts(node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID) -> Originals:
    """For the writer's originality check: stored competitor captions and followed names."""
    check(node, "competitor_texts")
    async with get_sessionmaker()() as s:
        return await originals(s, workspace_id, brand_id)
