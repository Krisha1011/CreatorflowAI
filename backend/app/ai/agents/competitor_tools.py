"""Tools for the competitor discovery agent (allowlisted per node in tools.py).

The Instagram token is decrypted here for each read and never leaves this module. Other
accounts are only read through Meta's official Business Discovery.
"""

import re
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select

from app.ai.agents.context import RunFailed
from app.ai.agents.tools import check
from app.core.db import get_sessionmaker
from app.modules.competitors.models import Competitor
from app.modules.competitors.pictures import keep_pictures_quietly
from app.modules.competitors.service import MAX_TRACKED, product_names
from app.modules.integrations import crypto, instagram
from app.modules.integrations.service import get_account
from app.modules.onboarding.models import OnboardingSession

_MENTION = re.compile(r"@([A-Za-z0-9._]{1,30})")
_WEBSITE = re.compile(
    r"^(https?://|www\.)|\.(com|in|co|net|org|shop|store|io|co\.in|co\.uk)/?$", re.I
)


def mentions(captions: list[str]) -> list[str]:
    """Accounts @mentioned in captions, most mentioned first."""
    counts: dict[str, int] = {}
    for c in captions:
        for m in _MENTION.finditer(c or ""):
            name = m.group(1).lower().rstrip(".")
            if name:
                counts[name] = counts.get(name, 0) + 1
    return sorted(counts, key=lambda n: -counts[n])


def parse_names(text: str) -> list[dict[str, str]]:
    """The owner's answer ("@puma, nike.com") -> [{username}] / [{website}]."""
    out: list[dict[str, str]] = []
    for raw in re.split(r"[,;\n\s]+", text or ""):
        t = raw.strip()
        if not t:
            continue
        if "instagram.com/" in t.lower() or t.startswith("@") or not _WEBSITE.search(t):
            name = instagram.clean_username(t)
            if name and {"username": name} not in out:
                out.append({"username": name})
        elif {"website": t} not in out:
            out.append({"website": t})
    return out[:10]


async def _token(workspace_id: uuid.UUID) -> tuple[Any, str] | None:
    async with get_sessionmaker()() as s:
        acc = await get_account(s, workspace_id, "instagram")
    token = crypto.decrypt(acc.token_enc) if acc else None
    return (acc, token) if acc and token else None


async def competitor_context(
    node: str, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> dict[str, Any]:
    """Our own account (size, who we mention), the owner's named rivals, and what the
    owner already follows or dismissed."""
    check(node, "competitor_context")
    conn = await _token(workspace_id)
    if conn is None:
        raise RunFailed("Connect Instagram in Settings first, so competitors can be checked.")
    acc, token = conn
    try:
        me = await instagram.business_discovery(acc.external_id, token, acc.username)
    except instagram.GraphError as exc:
        raise RunFailed(str(exc)) from exc
    async with get_sessionmaker()() as s:
        ob = await s.scalar(
            select(OnboardingSession).where(OnboardingSession.workspace_id == workspace_id)
        )
        rows = (
            await s.execute(
                select(Competitor.key, Competitor.status, Competitor.username).where(
                    Competitor.brand_id == brand_id
                )
            )
        ).all()
        products = await product_names(s, brand_id)
    own = str(acc.username).lower()
    return {
        "own": {
            "username": own,
            "followers": me["followers"] if me else None,
            "mentions": mentions([p["caption"] for p in me["posts"]]) if me else [],
        },
        "owner_names": parse_names(str(((ob.answers or {}) if ob else {}).get("rivals") or "")),
        # Only Instagram accounts feed the snowball (a website-only competitor has none).
        "tracked": [u for _, st, u in rows if st == "tracked" and u],
        "skip": [own, *(k for k, st, _ in rows if st == "dismissed")],
        "products": products,
    }


async def business_discovery(
    node: str, workspace_id: uuid.UUID, username: str
) -> dict[str, Any] | None:
    """Another account's public profile and last 12 posts, or None if it can't be read."""
    check(node, "business_discovery")
    conn = await _token(workspace_id)
    if conn is None:
        return None
    acc, token = conn
    try:
        return await instagram.business_discovery(acc.external_id, token, username)
    except instagram.GraphError as exc:
        raise RunFailed(str(exc)) from exc


async def store_competitors(
    node: str,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    run_id: uuid.UUID,
    items: list[dict[str, Any]],
) -> int:
    """Save this run's suggestions. Dismissed accounts are never brought back, followed
    ones keep their status, and old suggestions this run didn't find again are removed.
    Accounts the owner named are followed straight away (up to the limit)."""
    check(node, "store_competitors")
    now = datetime.now(UTC)
    async with get_sessionmaker()() as s:
        existing = {
            c.key: c
            for c in await s.scalars(select(Competitor).where(Competitor.brand_id == brand_id))
        }
        tracked = sum(c.status == "tracked" for c in existing.values())
        kept: set[str] = set()
        for it in items:
            key = str(it["fields"]["username"])
            c = existing.get(key)
            if c is not None and c.status == "dismissed":
                continue
            if c is None:
                c = Competitor(workspace_id=workspace_id, brand_id=brand_id, key=key)
                c.status = "suggested"
                s.add(c)
            for k, v in it["fields"].items():
                setattr(c, k, v)
            if c.source != "owner":
                c.source = it["source"]
            c.run_id, c.checked_at = run_id, now
            if it["source"] == "owner" and c.status != "tracked" and tracked < MAX_TRACKED:
                c.status = "tracked"
                tracked += 1
            kept.add(key)
        for key, c in existing.items():
            if c.status == "suggested" and key not in kept:
                await s.delete(c)
        await s.commit()
    await keep_pictures_quietly(
        brand_id,
        {
            str(it["fields"]["username"]): it["fields"].get("picture_url")
            for it in items
            if str(it["fields"]["username"]) in kept
        },
    )
    return len(kept)
