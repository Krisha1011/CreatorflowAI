"""Competitors: list them, start a discovery run, add one by hand, track or dismiss.

Discovery itself is an agent run (ai/agents/competitors.py); this module only queues it
and serves what it stored.
"""

import hashlib
import uuid
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlparse

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.modules.brands import autofill
from app.modules.brands.models import Brand, BrandAsset
from app.modules.brands.schemas import GuidelinesRead
from app.modules.brands.service import get_brand, latest_guidelines
from app.modules.competitors import scoring
from app.modules.competitors.models import Competitor
from app.modules.competitors.pictures import drop_picture, keep_pictures_quietly, picture_link
from app.modules.competitors.schemas import (
    CompetitorIn,
    CompetitorList,
    CompetitorRead,
    DiscoveryRun,
)
from app.modules.integrations import crypto, instagram
from app.modules.integrations.models import SocialAccount
from app.modules.integrations.service import get_account
from app.modules.jobs import service as jobs
from app.modules.workflows.models import WorkflowRun
from app.modules.workspaces.models import Workspace

INTENT = "competitor_discovery"
MAX_TRACKED = 5
ACTIVE_RUN = ("queued", "running")


def profile_text(brand: Brand, g: GuidelinesRead, products: list[str]) -> str:
    """Our brand in a few lines: what competitors' posts are compared with."""
    return ". ".join(
        x
        for x in (
            brand.name,
            brand.description,
            brand.industry or "",
            ", ".join(g.audience.segments),
            ", ".join(g.words_to_use),
            ", ".join(products),
        )
        if x
    )


async def product_names(session: AsyncSession, brand_id: uuid.UUID) -> list[str]:
    rows = await session.scalars(
        select(BrandAsset.name).where(BrandAsset.brand_id == brand_id, BrandAsset.kind == "product")
    )
    return [n for n in rows if n][:12]


async def latest_run(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID, intent: str = INTENT
) -> WorkflowRun | None:
    run: WorkflowRun | None = await session.scalar(
        select(WorkflowRun)
        .where(
            WorkflowRun.workspace_id == workspace_id,
            WorkflowRun.brand_id == brand_id,
            WorkflowRun.intent == intent,
        )
        .order_by(WorkflowRun.created_at.desc())
        .limit(1)
    )
    return run


async def lock_brand(session: AsyncSession, brand_id: uuid.UUID, intent: str) -> None:
    """Hold a lock on starting this kind of run for this brand until the transaction ends,
    so two clicks (or a click and the weekly job) can't both start a paid run."""
    digest = hashlib.blake2b(f"{intent}:{brand_id}".encode(), digest_size=8).digest()
    key = int.from_bytes(digest, "big", signed=True)
    await session.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": key})


async def market_for(session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID) -> str:
    """The last market searched, else a guess from the workspace timezone."""
    run = await latest_run(session, workspace_id, brand_id)
    if run and (run.request or {}).get("market"):
        return str(run.request["market"])
    ws = await session.get(Workspace, workspace_id)
    return scoring.market_for_timezone(ws.timezone if ws else None)


def read(c: Competitor) -> CompetitorRead:
    return CompetitorRead(
        id=c.id,
        username=c.username,
        name=c.name,
        biography=c.biography,
        website=c.website,
        picture_url=picture_link(c),
        followers=c.followers,
        engagement_rate=c.engagement_rate,
        last_post_at=c.last_post_at,
        market=c.market,
        label=c.label,
        score=c.score,
        reasons=[str(r) for r in c.reasons or []],
        source=c.source,
        status=c.status,
        created_at=c.created_at,
    )


async def listing(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> CompetitorList:
    await get_brand(session, workspace_id, brand_id)  # 404 for another workspace's brand
    rows = (
        await session.scalars(
            select(Competitor)
            .where(Competitor.workspace_id == workspace_id, Competitor.brand_id == brand_id)
            .order_by(Competitor.status.desc(), Competitor.score.desc())  # tracked first
        )
    ).all()
    dismissed = sorted(
        (c for c in rows if c.status == "dismissed"), key=lambda c: c.updated_at, reverse=True
    )
    run = await latest_run(session, workspace_id, brand_id)
    return CompetitorList(
        market=await market_for(session, workspace_id, brand_id),
        max_tracked=MAX_TRACKED,
        instagram_connected=await get_account(session, workspace_id, "instagram") is not None,
        run=DiscoveryRun(id=run.id, status=run.status, error=run.error, created_at=run.created_at)
        if run
        else None,
        items=[read(c) for c in rows if c.status != "dismissed"],
        dismissed=[read(c) for c in dismissed],
    )


async def start_discovery(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID | None,
    market: str | None = None,
) -> WorkflowRun:
    """Queue a discovery run (one at a time per brand). It shows in the Activity log."""
    brand = await get_brand(session, workspace_id, brand_id)
    await lock_brand(session, brand_id, INTENT)  # released when the new run is committed
    run = await latest_run(session, workspace_id, brand_id)
    if run and run.status in ACTIVE_RUN:
        return run
    market = scoring.chosen_market(market) or await market_for(session, workspace_id, brand_id)
    where = " worldwide" if market == scoring.WORLDWIDE else f" in {market}" if market else ""
    run = WorkflowRun(
        workspace_id=workspace_id,
        brand_id=brand.id,
        created_by=user_id,
        intent=INTENT,
        title="Finding competitors" + where,
        request={"market": market},
        trace_id=uuid.uuid4().hex,
    )
    session.add(run)
    await session.commit()
    await session.refresh(run)
    pool = await jobs.get_pool()
    try:
        await pool.enqueue_job("run_workflow_job", str(run.id), _job_id=f"run:{run.id}")
    except Exception:  # the queue being down must not break onboarding or the page
        run.status, run.error = "failed", "Queue unavailable"
        await session.commit()
    return run


async def _tracked_count(session: AsyncSession, brand_id: uuid.UUID) -> int:
    n = await session.scalar(
        select(func.count())
        .select_from(Competitor)
        .where(Competitor.brand_id == brand_id, Competitor.status == "tracked")
    )
    return int(n or 0)


async def _get(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID, cid: uuid.UUID
) -> Competitor:
    c = await session.get(Competitor, cid)
    if c is None or c.workspace_id != workspace_id or c.brand_id != brand_id:
        raise AppError(404, "not_found", "Competitor not found")
    return c


async def set_status(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    cid: uuid.UUID,
    status: str,
) -> Competitor:
    c = await _get(session, workspace_id, brand_id, cid)
    if status == "tracked" and c.status != "tracked":
        if await _tracked_count(session, brand_id) >= MAX_TRACKED:
            raise AppError(
                409, "too_many", f"You can follow {MAX_TRACKED} competitors. Remove one first."
            )
    c.status = status
    await session.commit()
    await session.refresh(c)
    return c


async def remove(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID, cid: uuid.UUID
) -> None:
    c = await _get(session, workspace_id, brand_id, cid)
    key = c.picture_key
    await session.delete(c)
    await session.commit()
    await drop_picture(key)


# ---------------- adding one by hand ----------------
async def _connected(
    session: AsyncSession, workspace_id: uuid.UUID
) -> tuple[SocialAccount, str] | None:
    acc = await get_account(session, workspace_id, "instagram")
    token = crypto.decrypt(acc.token_enc) if acc else None
    return (acc, token) if acc and token else None


async def _discover(acc: SocialAccount, token: str, username: str) -> dict[str, Any] | None:
    try:
        return await instagram.business_discovery(acc.external_id, token, username)
    except instagram.GraphError as exc:
        raise AppError(502, "instagram_error", str(exc)) from exc


async def _upsert(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID,
    key: str,
    fields: dict[str, Any],
) -> Competitor:
    c = await session.scalar(
        select(Competitor).where(Competitor.brand_id == brand_id, Competitor.key == key)
    )
    if c is None:
        c = Competitor(workspace_id=workspace_id, brand_id=brand_id, key=key)
        session.add(c)
    for k, v in fields.items():
        setattr(c, k, v)
    c.source, c.added_by, c.checked_at = "owner", user_id, datetime.now(UTC)
    if c.status != "tracked":
        room = await _tracked_count(session, brand_id) < MAX_TRACKED
        c.status = "tracked" if room else "suggested"
    await session.commit()
    await keep_pictures_quietly(brand_id, {key: fields.get("picture_url")})
    await session.refresh(c)
    return c


def account_fields(
    acc: dict[str, Any],
    *,
    market: str,
    ours: int | None,
    closeness: float,
    why: str,
    owner: bool,
) -> dict[str, Any]:
    """The columns for one checked Instagram account (agent and hand-added alike)."""
    s = scoring.stats(acc)
    mkt = scoring.in_market(acc, market)
    return {
        "username": acc["username"],
        "name": str(acc.get("name") or acc["username"])[:200],
        "biography": str(acc.get("biography") or "")[:300],
        "website": str(acc.get("website") or "")[:300] or None,
        "picture_url": acc.get("picture_url"),
        "followers": s.followers,
        "media_count": acc.get("media_count"),
        "engagement_rate": s.engagement_rate,
        "last_post_at": s.last_post_at,
        "market": market,
        "label": scoring.label_for(s.followers, ours),
        "score": scoring.score(closeness=closeness, market=mkt, s=s, ours=ours),
        "reasons": scoring.reasons(why=why, owner=owner, market=market, in_mkt=mkt, s=s, ours=ours),
    }


async def add(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID,
    data: CompetitorIn,
) -> Competitor:
    """Check the account (or website) now and follow it. Raises AppError with a message
    the owner can act on when it can't be read."""
    brand = await get_brand(session, workspace_id, brand_id)
    market = await market_for(session, workspace_id, brand_id)
    conn = await _connected(session, workspace_id)
    website = (data.website or "").strip()
    username: str | None = None
    found_site: autofill.Found | None = None

    if (data.username or "").strip():
        username = instagram.clean_username(data.username or "")
        if not username:
            raise AppError(422, "bad_username", "That doesn't look like an Instagram username")
    else:
        found_site = autofill.Found()
        await autofill.read_website(website, found_site)  # AppError when it can't be read
        own = conn[0].username.lower() if conn else ""
        username = next((n for n in found_site.instagram if n != own), None)

    if username:
        if conn is None:
            raise AppError(
                409,
                "instagram_not_connected",
                "Connect Instagram in Settings first, so we can check the account.",
            )
        acc, token = conn
        if username == acc.username.lower():
            raise AppError(422, "own_account", "That's your own account")
        found = await _discover(acc, token, username)
        if found:
            me = await _discover(acc, token, acc.username)
            ours = int(me["followers"]) if me else None
            g = await latest_guidelines(session, workspace_id, brand_id)
            ours_text = profile_text(brand, g, await product_names(session, brand_id))
            [sim] = await scoring.similarities(ours_text, [scoring.account_text(found)])
            fields = account_fields(
                found, market=market, ours=ours, closeness=sim, why="", owner=True
            )
            if found_site and not fields["website"]:
                fields["website"] = found_site.website
            return await _upsert(
                session,
                workspace_id=workspace_id,
                brand_id=brand_id,
                user_id=user_id,
                key=found["username"],
                fields=fields,
            )
        if not found_site:
            raise AppError(
                422,
                "cant_read",
                f"@{username} can't be read: it doesn't exist, or it's a personal account. "
                "Only Business and Creator accounts can be checked. Add their website instead.",
            )

    # A website without a readable Instagram account: follow the website alone.
    assert found_site is not None
    host = urlparse(found_site.website or "").netloc.lower().removeprefix("www.")
    if not host:
        raise AppError(422, "bad_website", "That website couldn't be read")
    return await _upsert(
        session,
        workspace_id=workspace_id,
        brand_id=brand_id,
        user_id=user_id,
        key=host,
        fields={
            "username": None,
            "name": (found_site.name_hint or host)[:200],
            "website": found_site.website,
            "market": market,
            "label": "direct_rival",
            "score": 0,
            "reasons": ["You named them", "Website only: no Instagram account we could read"],
        },
    )
