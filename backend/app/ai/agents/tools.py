"""Agent tools: plain, typed functions with an allowlist per node.

The workspace and brand always come from the workflow state (set server-side
when the run was created), never from model output, so a prompt-injected document
can't make an agent read or write another tenant's data. Every use is logged.
"""

import asyncio
import logging
import uuid
from collections.abc import Callable
from datetime import date, datetime, time, timedelta
from typing import Any, TypeVar
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.ai.rag.retrieval import Retrieved, retrieve
from app.core.db import get_sessionmaker
from app.modules.brands.models import Brand
from app.modules.brands.schemas import GuidelinesRead
from app.modules.brands.service import get_brand, latest_guidelines
from app.modules.campaigns.models import Campaign
from app.modules.content.models import ContentAsset, ContentStatusHistory, ContentVersion
from app.modules.content.service import set_status
from app.modules.workspaces.models import Workspace

log = logging.getLogger(__name__)

F = TypeVar("F", bound=Callable[..., Any])

# Which node may call which tool. Content Creation can't schedule; Calendar can't write.
ALLOWLIST: dict[str, frozenset[str]] = {
    "brand_intelligence": frozenset({"get_brand_profile", "retrieve_knowledge"}),
    "content_strategy": frozenset({"get_brand_profile"}),
    "content_creation": frozenset({"get_brand_profile"}),
    "validation": frozenset({"get_brand_profile", "competitor_texts"}),
    "supervisor": frozenset({"load_content"}),
    "save_drafts": frozenset({"save_draft", "save_revision"}),
    "creative_asset": frozenset({"generate_post_images"}),
    "human_approval": frozenset({"set_review_status"}),
    "calendar": frozenset({"propose_slots"}),
    # Onboarding: each step reads only what it needs; only human_confirm writes the brand.
    "collect_answers": frozenset({"instagram_connected"}),
    "read_instagram": frozenset({"instagram_feed", "fetch_image"}),
    "read_website": frozenset({"read_website", "fetch_image"}),
    "look_at_photos": frozenset({"fetch_image"}),
    "draft_profile": frozenset({"current_brand_name"}),
    "check_draft": frozenset({"current_brand_name"}),
    "human_confirm": frozenset({"save_brand_profile"}),
    # After onboarding: proposals only, never a direct change.
    "brand_update": frozenset({"get_brand_profile", "brand_material", "store_proposals"}),
    # Competitor discovery: reads public accounts through Meta; only the last step writes.
    "load_profile": frozenset({"get_brand_profile", "competitor_context"}),
    "find_candidates": frozenset({"business_discovery"}),
    "read_websites": frozenset({"read_website"}),
    "verify_accounts": frozenset({"business_discovery"}),
    "score_and_save": frozenset({"store_competitors"}),
    # Competitor insights: reads public posts through Meta; only the last step writes.
    "load_insights": frozenset({"get_brand_profile", "insight_context"}),
    "read_posts": frozenset({"account_posts", "keep_pictures"}),
    "describe_posts": frozenset({"fetch_image", "save_thumbnail", "kept_thumbnail"}),
    "find_moves": frozenset({"resolve_links"}),
    "save_insights": frozenset({"store_insights"}),
    "picture_ideas": frozenset({"draw_idea_pictures"}),
}


class ToolNotAllowed(PermissionError):
    pass


def check(node: str, tool: str) -> None:
    if tool not in ALLOWLIST.get(node, frozenset()):
        log.warning("blocked tool call", extra={"node": node, "tool": tool})
        raise ToolNotAllowed(f"{node} may not call {tool}")
    log.info("tool call", extra={"node": node, "tool": tool})


async def get_brand_profile(
    node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> tuple[Brand, GuidelinesRead]:
    check(node, "get_brand_profile")
    async with get_sessionmaker()() as s:
        brand = await get_brand(s, workspace_id, brand_id)
        g = await latest_guidelines(s, workspace_id, brand_id)
        return brand, g


async def retrieve_knowledge(
    node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID, query: str, k: int = 6
) -> list[Retrieved]:
    check(node, "retrieve_knowledge")
    async with get_sessionmaker()() as s:
        return await retrieve(
            s, workspace_id=workspace_id, brand_id=brand_id, query=query, k=k, exclude_flagged=True
        )


async def save_draft(
    node: str,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    run_id: uuid.UUID,
    user_id: uuid.UUID | None,
    campaign_id: uuid.UUID | None = None,
    draft: dict[str, Any],
    status: str,
    author: str,
    prompt_version: str,
    guideline_version: int,
) -> uuid.UUID:
    """Create the content row + version 1. Idempotent per (run, slot) so a resumed run
    never saves the same draft twice."""
    check(node, "save_draft")
    async with get_sessionmaker()() as s:
        existing = await s.scalar(
            select(ContentAsset.id).where(
                ContentAsset.run_id == run_id,
                ContentAsset.brief["slot_key"].astext == draft["key"],
            )
        )
        if existing:
            return existing
        payload = draft["payload"]
        title = (payload.get("hook") or draft["request"]["brief"]).strip().splitlines()[0][:120]
        asset = ContentAsset(
            workspace_id=workspace_id,
            brand_id=brand_id,
            run_id=run_id,
            campaign_id=campaign_id,
            title=title,
            format=draft["format"],
            platform=draft["platform"],
            status=status,
            brief={**draft["request"], "slot_key": draft["key"]},
            current=payload,
            validation=draft["validation"],
            sources=draft["sources"],
            created_by=user_id,
        )
        s.add(asset)
        await s.flush()
        s.add(
            ContentVersion(
                workspace_id=workspace_id,
                content_id=asset.id,
                version=1,
                payload=payload,
                validation=draft["validation"],
                sources=draft["sources"],
                assumptions=draft.get("assumptions", [])[:20],
                edited_by_user=False,
                author=author,
                model=draft.get("model"),
                prompt_version=prompt_version,
                guideline_version=guideline_version,
            )
        )
        s.add(
            ContentStatusHistory(
                workspace_id=workspace_id,
                content_id=asset.id,
                from_status=None,
                to_status=status,
                actor_id=user_id,
                source="agent",
                note=f"written by run {run_id}",
            )
        )
        await s.commit()
        return asset.id


async def load_content(node: str, workspace_id: uuid.UUID, content_id: uuid.UUID) -> ContentAsset:
    check(node, "load_content")
    async with get_sessionmaker()() as s:
        asset = await s.scalar(
            select(ContentAsset).where(
                ContentAsset.id == content_id,
                ContentAsset.workspace_id == workspace_id,
                ContentAsset.deleted_at.is_(None),
            )
        )
    if asset is None:
        from app.core.errors import AppError

        raise AppError(404, "not_found", "Content not found")
    return asset


async def save_revision(
    node: str,
    *,
    workspace_id: uuid.UUID,
    content_id: uuid.UUID,
    run_id: uuid.UUID,
    draft: dict[str, Any],
    feedback: str,
    author: str,
    prompt_version: str,
    guideline_version: int,
) -> int:
    """Save an AI rewrite as the next version of the same post (it stays a draft for the
    editor to check). Idempotent per run. Returns the version number."""
    from sqlalchemy import func

    check(node, "save_revision")
    async with get_sessionmaker()() as s:
        asset = await s.scalar(
            select(ContentAsset)
            .where(ContentAsset.id == content_id, ContentAsset.workspace_id == workspace_id)
            .with_for_update()
        )
        if asset is None:
            from app.core.errors import AppError

            raise AppError(404, "not_found", "Content not found")
        done = (asset.brief or {}).get("ai_revision") or {}
        if done.get("run_id") == str(run_id):
            return int(done.get("version", 0))
        if asset.status != "draft":
            from app.core.errors import AppError

            raise AppError(
                409, "invalid_transition", f"The post is {asset.status} now, so it wasn't changed"
            )
        latest = await s.scalar(
            select(func.max(ContentVersion.version)).where(ContentVersion.content_id == asset.id)
        )
        version = (latest or 0) + 1
        asset.current = draft["payload"]
        asset.validation = draft["validation"]
        asset.sources = draft["sources"]
        asset.brief = {
            **(asset.brief or {}),
            "ai_revision": {
                "run_id": str(run_id),
                "version": version,
                "feedback": feedback[:2000],
                "at": datetime.now().astimezone().isoformat(),
            },
        }
        asset.updated_at = datetime.now().astimezone()
        s.add(
            ContentVersion(
                workspace_id=workspace_id,
                content_id=asset.id,
                version=version,
                payload=draft["payload"],
                validation=draft["validation"],
                sources=draft["sources"],
                assumptions=draft.get("assumptions", [])[:20],
                edited_by_user=False,
                author=author,
                model=draft.get("model"),
                prompt_version=prompt_version,
                guideline_version=guideline_version,
            )
        )
        await s.commit()
        return version


async def set_review_status(
    node: str,
    *,
    workspace_id: uuid.UUID,
    content_ids: list[uuid.UUID],
    from_status: str,
    to_status: str,
    comment: str | None = None,
    actor_id: uuid.UUID | None = None,
) -> list[uuid.UUID]:
    """Move this run's drafts between review states (only those still in `from_status`)."""
    check(node, "set_review_status")
    async with get_sessionmaker()() as s:
        rows = (
            await s.scalars(
                select(ContentAsset).where(
                    ContentAsset.workspace_id == workspace_id,
                    ContentAsset.id.in_(content_ids),
                    ContentAsset.status == from_status,
                )
            )
        ).all()
        for a in rows:
            a.review_comment = comment if to_status == "draft" else None
            set_status(s, a, to_status, actor_id=actor_id, source="agent", note=comment)
        await s.commit()
        return [a.id for a in rows]


# Local posting times that tend to work per platform (simple heuristics until Phase 8
# analytics can learn them from real performance).
BEST_TIME = {
    "instagram": time(18, 30),
    "linkedin": time(9, 30),
    "facebook": time(13, 0),
    "youtube": time(17, 0),
}


async def propose_slots(
    node: str,
    *,
    workspace_id: uuid.UUID,
    items: list[dict[str, Any]],
    start: date | None = None,
    campaign_id: uuid.UUID | None = None,
) -> list[dict[str, Any]]:
    """One post per day from tomorrow (or the campaign's first day, if later), at the
    platform's usual best local time."""
    check(node, "propose_slots")
    async with get_sessionmaker()() as s:
        ws = await s.get(Workspace, workspace_id)
        camp = await s.get(Campaign, campaign_id) if campaign_id else None
    tz = ZoneInfo(ws.timezone if ws else "UTC")
    first = start or (datetime.now(tz).date() + timedelta(days=1))
    if camp and camp.workspace_id == workspace_id:
        first = max(first, camp.start_date.astimezone(tz).date())
    out = []
    for i, it in enumerate(items):
        local = datetime.combine(
            first + timedelta(days=i), BEST_TIME.get(it["platform"], time(12, 0)), tz
        )
        out.append({**it, "slot": local.isoformat()})
    return out


async def generate_post_images(
    node: str,
    *,
    workspace_id: uuid.UUID,
    content_ids: list[uuid.UUID],
    run_id: uuid.UUID | None,
    feedback: str | None = None,
) -> list[Any]:
    """Make each post's images (two posts at a time; each post also limits its own).
    `feedback` is a reviewer's comment about the image, which the new scene follows."""
    check(node, "generate_post_images")
    from app.ai.images.creative import illustrate

    gate = asyncio.Semaphore(2)

    async def go(cid: uuid.UUID) -> Any:
        async with gate:
            return await illustrate(
                cid, run_id=run_id, node=node, workspace_id=workspace_id, feedback=feedback
            )

    return list(await asyncio.gather(*(go(c) for c in content_ids)))
