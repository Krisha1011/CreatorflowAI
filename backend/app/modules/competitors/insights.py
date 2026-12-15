"""What an account posts, measured in code (exact numbers, no model): posting rhythm, the
format mix and how each format does, the top posts, hashtags and questions. And the gaps
between our account and the competitors we follow that follow from those numbers.

Engagement is compared with the account's own average ("2.4x their usual"), so a brand with
1.5M followers and one with 20K can be compared fairly.
"""

import re
from collections import Counter
from datetime import UTC, datetime
from statistics import mean, median
from typing import Any
from zoneinfo import ZoneInfo

FORMATS = ("reel", "carousel", "photo", "video")
FORMAT_NAMES = {"reel": "reels", "carousel": "carousels", "photo": "photos", "video": "videos"}
TOP_POSTS = 3  # shown as evidence and looked at by the model
KEEP_POSTS = 5  # stored per competitor for the evidence links and the originality check
RECENT_POSTS = 3  # their newest posts, shown on the Compare page with a better way to write ours
# Their post next to ours is a picture next to a picture: photos and carousels, never reels or
# videos. Their best few are kept, for the model to find the one showing a product like ours.
STILL_FORMATS = ("photo", "carousel")
PAIR_POSTS = 3
_HASHTAG = re.compile(r"#(\w{2,60})", re.UNICODE)
_DAYS = ("Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays")


def when(ts: Any) -> datetime | None:
    try:
        return datetime.fromisoformat(str(ts).replace("+0000", "+00:00"))
    except ValueError:
        return None


def engagement(p: dict[str, Any], comments_only: bool = False) -> int:
    """Likes + comments, or comments alone (likes are None when the account hides them)."""
    comments = int(p.get("comments") or 0)
    return comments if comments_only else int(p.get("likes") or 0) + comments


def vs_average(rel: float) -> str:
    """A post's (or format's) lift in words people read at a glance: "140% more likes and
    comments than usual" (than the account's average post), not a ratio like "2.4 times"."""
    pct = round(abs(rel - 1) * 100)
    if rel >= 1.05:
        return f"{pct}% more likes and comments than usual"
    if rel <= 0.95:
        return f"{pct}% fewer likes and comments than usual"
    return "about as many likes and comments as usual"


def hides_likes(posts: list[dict[str, Any]]) -> bool:
    """Does the account hide likes on any of these posts? Then its posts are compared on
    comments alone: a hidden count isn't zero, and mixing would make the rest look better."""
    return any(p.get("likes") is None for p in posts)


def numbered(acc: dict[str, Any]) -> list[dict[str, Any]]:
    """The account's posts, newest first, numbered from 1 (the model refers to them so), with
    each post's engagement compared with the account's average."""
    posts = sorted(
        (p for p in acc.get("posts") or [] if when(p.get("timestamp"))),
        key=lambda p: when(p["timestamp"]) or datetime.min.replace(tzinfo=UTC),
        reverse=True,
    )
    co = hides_likes(posts)
    avg = mean(engagement(p, co) for p in posts) if posts else 0
    return [
        {**p, "n": i, "relative": round(engagement(p, co) / avg, 2) if avg else 1.0}
        for i, p in enumerate(posts, 1)
    ]


def measure(acc: dict[str, Any], tz: str = "UTC") -> dict[str, Any]:
    posts = numbered(acc)
    n = len(posts)
    followers = int(acc.get("followers") or 0)
    out: dict[str, Any] = {"posts": n, "followers": followers}
    if not n:
        return out
    zone = ZoneInfo(tz)
    times = [when(p["timestamp"]) for p in posts]
    stamps = [t for t in times if t]
    span = (max(stamps) - min(stamps)).total_seconds() / 86400 if len(stamps) > 1 else 0
    out["posts_per_week"] = round(7 * (n - 1) / span, 1) if span >= 1 else float(n)
    days = Counter(t.astimezone(zone).weekday() for t in stamps)
    out["top_days"] = [_DAYS[d] for d, c in days.most_common(2) if c >= 2]
    # Monday to Sunday: how many posts went out that day, and how they did against the
    # account's usual (null on a day with none). The Compare page draws the week from it.
    by_day: dict[int, list[float]] = {}
    for p, t in zip(posts, times, strict=True):
        if t:
            by_day.setdefault(t.astimezone(zone).weekday(), []).append(p["relative"])
    out["week"] = [
        {
            "posts": len(by_day.get(d, [])),
            "relative": round(mean(by_day[d]), 2) if by_day.get(d) else None,
        }
        for d in range(7)
    ]

    formats: dict[str, dict[str, Any]] = {}
    for f in FORMATS:
        mine = [p for p in posts if p.get("format") == f]
        if mine:
            formats[f] = {
                "count": len(mine),
                "share": round(len(mine) / n, 2),
                "relative": round(mean(p["relative"] for p in mine), 2),
            }
    out["formats"] = formats
    tried = {f: v for f, v in formats.items() if v["count"] >= 2}
    out["best_format"] = max(tried, key=lambda f: tried[f]["relative"]) if tried else None

    # Engagement rate from the posts that show their likes; comments alone if none do.
    shown = [p for p in posts if p.get("likes") is not None]
    out["engagement_rate"] = (
        round(mean(engagement(p, not shown) for p in shown or posts) / followers, 4)
        if followers
        else None
    )
    tags = [t.lower() for p in posts for t in _HASHTAG.findall(p.get("caption") or "")]
    out["hashtags_per_post"] = round(len(tags) / n, 1)
    out["top_hashtags"] = [f"#{t}" for t, _ in Counter(tags).most_common(5)]
    out["caption_words"] = int(median(len((p.get("caption") or "").split()) for p in posts))
    out["question_share"] = round(sum("?" in (p.get("caption") or "") for p in posts) / n, 2)
    ranked = sorted(posts, key=lambda p: -p["relative"])
    keep = ranked[:KEEP_POSTS]
    # Plus the best post of each format that isn't in already: the Compare page shows each
    # brand's best reel, carousel and photo side by side.
    for f in FORMATS:
        best = next((p for p in ranked if p.get("format") == f), None)
        if best and best not in keep:
            keep.append(best)
    # Plus their best few photos and carousels: their post next to ours is one of those.
    for p in [p for p in ranked if p.get("format") in STILL_FORMATS][:PAIR_POSTS]:
        if p not in keep:
            keep.append(p)
    out["top"] = [_post(p) for p in keep]
    out["recent"] = [_post(p) for p in posts[:RECENT_POSTS]]  # newest first
    return out


def _post(p: dict[str, Any]) -> dict[str, Any]:
    return {
        "n": p["n"],
        "id": p.get("id") or "",
        "permalink": p.get("permalink") or "",
        "format": p.get("format") or "photo",
        "relative": p["relative"],
        "likes": p.get("likes"),
        "comments": int(p.get("comments") or 0),
        "timestamp": p.get("timestamp"),
        "caption": (p.get("caption") or "")[:500],
        "image_url": p.get("image_url"),
    }


def _count(n: float) -> str:
    return f"{n:g}"


def gaps(ours: dict[str, Any], theirs: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Plain differences between our numbers and the followed competitors' numbers, each with
    the accounts it comes from. `theirs` is username -> stats."""
    out: list[dict[str, Any]] = []
    rivals = {u: s for u, s in theirs.items() if s.get("posts")}
    if not rivals or not ours.get("posts"):
        return out

    # How often they post.
    rates = [s.get("posts_per_week", 0) for s in rivals.values()]
    avg_rate, our_rate = mean(rates), ours.get("posts_per_week", 0)
    if avg_rate >= max(our_rate * 1.5, our_rate + 1):
        out.append(
            {
                "text": f"Your competitors post about {_count(round(avg_rate))} times a week; "
                f"you post {_count(round(our_rate, 1))}.",
                "usernames": sorted(rivals),
            }
        )

    # The format that works best for most of them, and how little we use it.
    best = Counter(s["best_format"] for s in rivals.values() if s.get("best_format"))
    if best:
        fmt, wins = best.most_common(1)[0]
        lifts = [s["formats"][fmt]["relative"] for s in rivals.values() if fmt in s["formats"]]
        our_share = (ours.get("formats") or {}).get(fmt, {}).get("share", 0)
        their_share = mean(s["formats"].get(fmt, {}).get("share", 0) for s in rivals.values())
        if wins >= max(1, len(rivals) / 2) and our_share < their_share:
            name = FORMAT_NAMES.get(fmt, fmt)
            out.append(
                {
                    "text": f"{name.capitalize()} do best for {wins} of {len(rivals)} competitors "
                    f"(at best {vs_average(max(lifts))}); "
                    f"{round(our_share * 100)}% of your recent posts are {name}.",
                    "usernames": sorted(
                        u for u, s in rivals.items() if s.get("best_format") == fmt
                    ),
                }
            )

    # Questions that start conversations.
    q_theirs = mean(s.get("question_share", 0) for s in rivals.values())
    if q_theirs >= 0.3 and ours.get("question_share", 0) <= q_theirs / 2:
        out.append(
            {
                "text": f"{round(q_theirs * 100)}% of their captions ask a question; "
                f"{round(ours.get('question_share', 0) * 100)}% of yours do.",
                "usernames": sorted(u for u, s in rivals.items() if s.get("question_share", 0)),
            }
        )
    return out
