"""How close and how important a competitor is: plain rules over real numbers.

The model only suggests names. Everything shown as a number or a label is computed here
from what Meta returned, so it can't be made up.
"""

import math
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlparse

from app.ai.rag.embeddings import get_embedder

ACTIVE_DAYS = 90  # no post for longer: not suggested
RECENT_DAYS = 30
LEADER_RATIO = 3.0  # this many times our followers (or more): a leader to learn from
LEADER_FOLLOWERS = 100_000  # when our own size is unknown
TEXT_MAX = 2000

# The workspace timezone is the first guess at the market; the owner can change it.
_TZ_MARKET = {
    "Asia/Kolkata": "India",
    "Asia/Calcutta": "India",
    "Asia/Dubai": "United Arab Emirates",
    "Asia/Singapore": "Singapore",
    "Asia/Karachi": "Pakistan",
    "Asia/Dhaka": "Bangladesh",
    "Asia/Colombo": "Sri Lanka",
    "Asia/Kathmandu": "Nepal",
    "Europe/London": "United Kingdom",
    "Europe/Berlin": "Germany",
    "Europe/Paris": "France",
    "Australia/Sydney": "Australia",
    "America/Toronto": "Canada",
}
# Words that place an account in a market (in its name, bio, username or website).
_HINTS = {
    "India": ("india", "indian", "bharat", "🇮🇳"),
    "United States": ("usa", "united states", "america", "🇺🇸"),
    "United Kingdom": ("united kingdom", "britain", "london", "🇬🇧"),
    "United Arab Emirates": ("uae", "dubai", "emirates", "🇦🇪"),
}
_TLD = {
    "India": (".in",),
    "United Kingdom": (".uk",),
    "Australia": (".au",),
    "Canada": (".ca",),
    "Germany": (".de",),
    "France": (".fr",),
    "Singapore": (".sg",),
    "United Arab Emirates": (".ae",),
}


WORLDWIDE = "Anywhere"
_WORLDWIDE_WORDS = frozenset(
    {"", "anywhere", "worldwide", "world", "whole world", "global", "everywhere", "all"}
    | {"international", "any"}
)


def chosen_market(raw: str | None) -> str | None:
    """What the owner typed in "Looking in": None when they gave nothing (use the default),
    WORLDWIDE for an empty box or "anywhere"/"worldwide"/"global", else the place."""
    if raw is None:
        return None
    m = " ".join(raw.split())[:80]
    return WORLDWIDE if m.lower().strip(".!") in _WORLDWIDE_WORDS else m


def market_for_timezone(tz: str | None) -> str:
    if not tz:
        return ""
    if tz.startswith("America/") and tz not in _TZ_MARKET:
        return "United States"
    return _TZ_MARKET.get(tz, "")


def in_market(acc: dict[str, Any], market: str) -> bool:
    """Does the account say it's in this market (name, bio, username or website)?"""
    if not market:
        return False
    m = market.strip()
    text = " ".join(
        str(acc.get(k) or "") for k in ("username", "name", "biography", "website")
    ).lower()
    if any(h in text for h in (*_HINTS.get(m, ()), m.lower())):
        return True
    host = urlparse(str(acc.get("website") or "")).netloc.lower()
    return bool(host) and host.endswith(_TLD.get(m, ("\0",)))


def _when(ts: Any) -> datetime | None:
    try:
        return datetime.fromisoformat(str(ts).replace("+0000", "+00:00"))
    except ValueError:
        return None


@dataclass(frozen=True)
class Stats:
    followers: int
    engagement_rate: float | None  # (likes + comments) / followers, per post
    last_post_at: datetime | None
    days_since_post: int | None


def stats(acc: dict[str, Any], now: datetime | None = None) -> Stats:
    now = now or datetime.now(UTC)
    followers = int(acc.get("followers") or 0)
    posts = acc.get("posts") or []
    rates = [
        ((p.get("likes") or 0) + int(p.get("comments") or 0)) / followers
        for p in posts
        if followers
    ]
    times = [t for t in (_when(p.get("timestamp")) for p in posts) if t]
    last = max(times) if times else None
    return Stats(
        followers=followers,
        engagement_rate=round(sum(rates) / len(rates), 4) if rates else None,
        last_post_at=last,
        days_since_post=(now - last).days if last else None,
    )


def active(s: Stats) -> bool:
    return s.days_since_post is not None and s.days_since_post <= ACTIVE_DAYS


def ratio(theirs: int, ours: int | None) -> float | None:
    return theirs / ours if ours else None


def label_for(followers: int, ours: int | None) -> str:
    r = ratio(followers, ours)
    if r is None:
        return "leader" if followers >= LEADER_FOLLOWERS else "direct_rival"
    return "leader" if r > LEADER_RATIO else "direct_rival"


def score(*, closeness: float, market: bool, s: Stats, ours: int | None) -> int:
    """0-100: 60% how close (posts and bio, market), 40% how important (size, engagement,
    activity)."""
    r = ratio(s.followers, ours)
    if r is None:
        size = 0.6
    elif 0.3 <= r <= LEADER_RATIO:
        size = 1.0
    elif LEADER_RATIO < r <= 30:
        size = 0.8
    else:
        size = 0.5
    eng = 0.5 if s.engagement_rate is None else min(s.engagement_rate / 0.04, 1.0)
    days = s.days_since_post
    act = 1.0 if days is not None and days <= RECENT_DAYS else 0.6
    near = 0.75 * closeness + 0.25 * (1.0 if market else 0.0)
    importance = 0.4 * size + 0.4 * eng + 0.2 * act
    return round(100 * (0.6 * near + 0.4 * importance))


def compact(n: int) -> str:
    """Like Instagram: the exact number under 10,000, then cut down (never rounded up), so
    1,560,359 is "1.5M" and 629,483 is "629K"."""
    if n < 10_000:
        return f"{n:,}"
    for size, unit in ((1_000_000_000, "B"), (1_000_000, "M"), (1_000, "K")):
        if n >= size:
            whole, tenths = divmod(n * 10 // size, 10)
            return f"{whole}{unit}" if whole >= 100 or tenths == 0 else f"{whole}.{tenths}{unit}"
    return str(n)  # unreachable


def reasons(
    *, why: str, owner: bool, market: str, in_mkt: bool, s: Stats, ours: int | None
) -> list[str]:
    """Short lines for the card: why it was suggested, then the numbers behind it."""
    out: list[str] = []
    if owner:
        out.append("You named them")
    if why:
        out.append(why.strip().rstrip(".")[:140])
    if in_mkt and market:
        out.append(f"Also in {market}")
    r = ratio(s.followers, ours)
    if r is not None and 0.3 <= r <= LEADER_RATIO:
        out.append(f"About your size ({compact(s.followers)} followers)")
    elif r is not None and r > LEADER_RATIO:
        out.append(f"{int(r)}× your followers")  # noqa: RUF001  (cut down, like the counts)
    else:
        out.append(f"{compact(s.followers)} followers")
    if s.engagement_rate is not None and s.engagement_rate >= 0.03:
        out.append(f"Strong engagement ({s.engagement_rate:.1%} a post)")
    d = s.days_since_post
    if d is not None:
        out.append("Posted today" if d == 0 else f"Posted {d} day{'' if d == 1 else 's'} ago")
    return out[:5]


def account_text(acc: dict[str, Any]) -> str:
    caps = " ".join(str(p.get("caption") or "") for p in acc.get("posts") or [])
    return f"{acc.get('name', '')}. {acc.get('biography', '')}. {caps}"[:TEXT_MAX]


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)


async def similarities(ours: str, theirs: list[str]) -> list[float]:
    """How close each account's bio and captions are to our profile (embeddings, 0-1)."""
    if not theirs:
        return []
    vecs = await get_embedder().embed([ours[:TEXT_MAX], *theirs], "document")
    return [max(0.0, _cosine(vecs[0], v)) for v in vecs[1:]]


def relative(sims: list[float]) -> list[float]:
    """Closeness compared with the closest account found (embedding scales differ)."""
    top = max(sims, default=0.0)
    return [s / top if top > 0 else 0.0 for s in sims]
