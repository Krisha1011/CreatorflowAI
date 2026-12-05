"""Tools for the competitor insights agent and the writer's originality check (allowlisted
per node in tools.py). Other accounts are only read through Meta's Business Discovery; the
token is decrypted here and never leaves this module.
"""

import uuid
from typing import Any

from sqlalchemy import delete, select

from app.ai.agents.context import RunFailed
from app.ai.agents.tools import check
from app.ai.guardrails.originality import Originals
from app.core.db import get_sessionmaker
from app.modules.brands.models import BrandAsset
from app.modules.competitors.insight_service import originals
from app.modules.competitors.models import (
    Competitor,
    CompetitorPost,
    CompetitorReport,
    ContentIdea,
)
from app.modules.integrations import crypto, instagram
from app.modules.integrations.service import get_account
from app.modules.workspaces.models import Workspace


async def insight_context(
    node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> dict[str, Any]:
    """The competitors we follow (Instagram ones), our account, our products and timezone."""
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
    return {
        "own": str(acc.username).lower(),
        "competitors": [
            {"id": str(c.id), "username": c.username, "name": c.name or c.username} for c in rows
        ],
        "products": [{"id": str(i), "name": n} for i, n in products if n][:12],
        "timezone": (ws.timezone if ws else None) or "UTC",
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


async def store_insights(
    node: str,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    run_id: uuid.UUID,
    reports: list[dict[str, Any]],
    posts: list[dict[str, Any]],
    ideas: list[dict[str, Any]],
) -> int:
    """Replace the brand's reports and stored top posts, and its unused ideas, with this
    run's. Ideas already used or dismissed stay. Returns how many ideas were saved."""
    check(node, "store_insights")
    async with get_sessionmaker()() as s:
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
                )
            )
        for i in ideas:
            s.add(
                ContentIdea(
                    workspace_id=workspace_id,
                    brand_id=brand_id,
                    run_id=run_id,
                    title=i["title"][:200],
                    format=i["format"],
                    hook=i["hook"][:300],
                    brief=i["brief"][:2000],
                    why=i["why"][:500],
                    evidence=i["evidence"],
                    product_id=uuid.UUID(i["product_id"]) if i.get("product_id") else None,
                    product_name=i.get("product_name", "")[:200],
                    status="new",
                )
            )
        await s.commit()
    return len(ideas)


async def competitor_texts(node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID) -> Originals:
    """For the writer's originality check: stored competitor captions and followed names."""
    check(node, "competitor_texts")
    async with get_sessionmaker()() as s:
        return await originals(s, workspace_id, brand_id)
