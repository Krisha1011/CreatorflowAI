"""Free stock videos for AI reel scenes, from the Pexels API (https://www.pexels.com/api/).

Pexels videos are free to use, also commercially, without attribution; we still keep who
made each one (shown in the reel's scene list). No PEXELS_API_KEY = no stock clips.
"""

import logging
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import get_settings

log = logging.getLogger(__name__)

SEARCH_URL = "https://api.pexels.com/videos/search"
TIMEOUT_S = 20
MAX_BYTES = 80 * 1024 * 1024
PER_SEARCH = 5

_transport: httpx.AsyncBaseTransport | None = None


def set_transport(t: httpx.AsyncBaseTransport | None) -> None:
    """Tests: answer Pexels requests without the network."""
    global _transport
    _transport = t


def available() -> bool:
    return bool(get_settings().pexels_api_key)


@dataclass(frozen=True)
class StockVideo:
    id: str
    link: str  # the MP4 to download
    page: str  # the video's Pexels page
    author: str
    duration: float
    width: int
    height: int

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "link": self.link,
            "page": self.page,
            "author": self.author,
            "duration": self.duration,
            "width": self.width,
            "height": self.height,
        }


def best_file(files: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The MP4 closest to 1080 wide in portrait (big enough, not needlessly large)."""
    mp4 = [
        f
        for f in files
        if str(f.get("file_type", "")).endswith("mp4") and f.get("link") and f.get("width")
    ]
    if not mp4:
        return None
    big = [f for f in mp4 if min(int(f["width"]), int(f.get("height") or 0)) >= 720]
    pool = big or mp4
    return min(pool, key=lambda f: abs(min(int(f["width"]), int(f.get("height") or 0)) - 1080))


def parse_search(data: dict[str, Any]) -> list[StockVideo]:
    out: list[StockVideo] = []
    for v in data.get("videos") or []:
        f = best_file(v.get("video_files") or [])
        if f is None:
            continue
        out.append(
            StockVideo(
                id=str(v.get("id")),
                link=str(f["link"]),
                page=str(v.get("url") or ""),
                author=str((v.get("user") or {}).get("name") or ""),
                duration=float(v.get("duration") or 0),
                width=int(f["width"]),
                height=int(f.get("height") or 0),
            )
        )
    return out


async def search(query: str, limit: int = PER_SEARCH) -> list[StockVideo]:
    """Portrait stock videos for a few words; [] without a key or when Pexels fails."""
    key = get_settings().pexels_api_key
    if not key or not query.strip():
        return []
    params: dict[str, str | int] = {
        "query": query.strip()[:80],
        "orientation": "portrait",
        "per_page": limit,
        "size": "medium",
    }
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_S, transport=_transport) as c:
            res = await c.get(SEARCH_URL, params=params, headers={"Authorization": key})
        if res.status_code != 200:
            log.warning("pexels search failed: %s", res.status_code)
            return []
        return parse_search(res.json())[:limit]
    except (httpx.HTTPError, ValueError):
        log.warning("pexels search failed", exc_info=True)
        return []


async def download(video: StockVideo, path: str) -> None:
    """Save the video's MP4 to `path` (cut off at MAX_BYTES)."""
    async with (
        httpx.AsyncClient(timeout=60, follow_redirects=True, transport=_transport) as c,
        c.stream("GET", video.link) as res,
    ):
        res.raise_for_status()
        size = 0
        with open(path, "wb") as f:  # noqa: ASYNC230
            async for chunk in res.aiter_bytes():
                size += len(chunk)
                if size > MAX_BYTES:
                    raise httpx.HTTPError("stock video too large")
                f.write(chunk)
