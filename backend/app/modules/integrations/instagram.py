"""Instagram through Meta's "Instagram API with Unified login" (graph.facebook.com).

Login: facebook.com/dialog/oauth with the app's login configuration (config_id); the
person picks their business portfolio and Instagram account. Posting: create a media
container from a public image URL, wait until it's ready, then publish it.
"""

import asyncio
import logging
import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

import httpx

from app.core.config import get_settings
from app.core.signing import signed_url
from app.modules.content.models import ContentAsset
from app.modules.publishing.publisher import PublishError, PublishResult

log = logging.getLogger(__name__)
# httpx logs every request URL at INFO; keep Graph URLs (codes, ids) out of the logs.
logging.getLogger("httpx").setLevel(logging.WARNING)

CALLBACK_PATH = "/api/v1/integrations/instagram/callback"
MAX_CAROUSEL = 10
CAPTION_MAX = 2200
POLL_S = 2.0
POLL_TRIES = 30  # ~1 minute for a container to be ready

_transport: httpx.AsyncBaseTransport | None = None


def set_transport(t: httpx.AsyncBaseTransport | None) -> None:
    """Test seam: route Graph calls to a fake."""
    global _transport
    _transport = t


class GraphError(RuntimeError):
    """Meta refused a call; `str()` is a message we can show the person."""

    def __init__(self, message: str, code: int | None = None) -> None:
        super().__init__(message)
        self.code = code  # Meta's error code (190 = the login expired)


def configured() -> bool:
    s = get_settings()
    return bool(s.meta_app_id and s.meta_app_secret and s.meta_login_config_id and public_base())


def public_base() -> str:
    s = get_settings()
    base = s.public_base_url.rstrip("/")
    return base if base.startswith("https://") and base != "https://" else ""


def redirect_uri() -> str:
    return public_base() + CALLBACK_PATH


def login_url(state: str) -> str:
    s = get_settings()
    q = {
        "client_id": s.meta_app_id,
        "config_id": s.meta_login_config_id,
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "state": state,
    }
    return "https://www.facebook.com/dialog/oauth?" + urlencode(q)


def _client(token: str | None = None) -> httpx.AsyncClient:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return httpx.AsyncClient(
        base_url=get_settings().meta_graph_url.rstrip("/"),
        headers=headers,
        timeout=30,
        transport=_transport,
    )


def _error(res: httpx.Response) -> GraphError:
    try:
        err = res.json().get("error") or {}
    except ValueError:
        err = {}
    msg = err.get("error_user_msg") or err.get("message") or f"Meta answered {res.status_code}"
    log.warning(
        "graph error",
        extra={"status": res.status_code, "code": err.get("code"), "sub": err.get("error_subcode")},
    )
    if err.get("code") == 190:
        msg = "Instagram access expired or was removed. Reconnect Instagram in Settings."
    return GraphError(msg, err.get("code"))


# Meta's "try again later" answers: temporary errors, throttling and rate limits.
TRANSIENT_CODES = frozenset({1, 2, 4, 17, 32, 341, 613})
RETRY_WAITS_S = (1.0, 3.0, 8.0)
UNREACHABLE = "Couldn't reach Instagram. Try again in a minute."


def _transient(res: httpx.Response) -> bool:
    """A refusal worth retrying: Meta's own server trouble or a rate limit."""
    if res.status_code >= 500 or res.status_code == 429:
        return True
    try:
        err = res.json().get("error") or {}
    except ValueError:
        return False
    return bool(err.get("is_transient")) or err.get("code") in TRANSIENT_CODES


async def _sleep(seconds: float) -> None:
    """Test seam: tests skip the waits."""
    await asyncio.sleep(seconds)


async def _call(c: httpx.AsyncClient, method: str, path: str, **params: Any) -> dict[str, Any]:
    """One Graph call. Reads (GET) are retried through passing trouble (no connection,
    Meta's 5xx, rate limits); a POST is retried only when it never reached Meta, so a
    post is never made twice."""
    for attempt in range(len(RETRY_WAITS_S) + 1):
        last = attempt == len(RETRY_WAITS_S)
        try:
            if method == "GET":
                res = await c.get(path, params=params)
            else:
                res = await c.post(path, data=params)
        except httpx.HTTPError as exc:
            sent = not isinstance(exc, httpx.ConnectError | httpx.ConnectTimeout)
            if last or (method != "GET" and sent):
                raise GraphError(UNREACHABLE) from exc
            await _sleep(RETRY_WAITS_S[attempt])
            continue
        if res.status_code >= 400:
            if method == "GET" and not last and _transient(res):
                await _sleep(RETRY_WAITS_S[attempt])
                continue
            raise _error(res)
        try:
            data: dict[str, Any] = res.json()
        except ValueError as exc:
            raise GraphError("Instagram sent an answer we couldn't read. Try again.") from exc
        return data
    raise GraphError(UNREACHABLE)  # not reached: the last attempt returns or raises


# ---------------- health ----------------
@dataclass(frozen=True)
class TokenCheck:
    """What Meta says about a saved login. `valid` None: Meta couldn't be asked now."""

    valid: bool | None
    expires_at: int | None = None  # unix seconds; None or 0 = never
    reason: str | None = None


async def check_token(token: str) -> TokenCheck:
    """Ask Meta whether the token still works (debug_token, with the app's own key)."""
    s = get_settings()
    try:
        # The app's own key goes in the header; Meta takes the token to check as a field.
        async with _client(f"{s.meta_app_id}|{s.meta_app_secret}") as c:
            data = await _call(c, "GET", "/debug_token", input_token=token)
    except GraphError as exc:
        if exc.code == 190:
            return TokenCheck(valid=False, reason=str(exc))
        return TokenCheck(valid=None)  # Meta unreachable or busy: decide later
    d = data.get("data") or {}
    if not d.get("is_valid"):
        why = (d.get("error") or {}).get("message")
        return TokenCheck(valid=False, reason=why or "Meta no longer accepts this login.")
    exp = d.get("expires_at")
    return TokenCheck(valid=True, expires_at=int(exp) if exp else None)


async def public_address_works() -> bool:
    """Is the public https address (the tunnel) answering? Meta sends people back there,
    so a login started while it's down can never finish."""
    base = public_base()
    if not base:
        return False
    try:
        async with httpx.AsyncClient(timeout=8, transport=_transport) as c:
            res = await c.get(base + "/api/v1/health", headers={"ngrok-skip-browser-warning": "1"})
    except httpx.HTTPError:
        return False
    return res.status_code == 200


# ---------------- login ----------------
@dataclass(frozen=True)
class Account:
    id: str
    username: str
    name: str | None
    picture_url: str | None
    media_count: int | None = None


async def exchange_code(code: str) -> tuple[str, int | None]:
    """The login code → (access token, seconds until it expires or None)."""
    s = get_settings()
    async with _client() as c:
        data = await _call(
            c,
            "GET",
            "/oauth/access_token",
            client_id=s.meta_app_id,
            client_secret=s.meta_app_secret,
            redirect_uri=redirect_uri(),
            code=code,
        )
    token = data.get("access_token")
    if not token:
        raise GraphError("Meta didn't return an access token. Try connecting again.")
    exp = data.get("expires_in")
    return await long_lived(str(token), int(exp) if exp else None)


async def long_lived(token: str, expires_in: int | None) -> tuple[str, int | None]:
    """Swap a short-lived login token (about an hour) for a long-lived one (about 60
    days), so posting and onboarding keep working. If Meta refuses, keep the short one."""
    s = get_settings()
    try:
        async with _client() as c:
            data = await _call(
                c,
                "GET",
                "/oauth/access_token",
                grant_type="fb_exchange_token",
                client_id=s.meta_app_id,
                client_secret=s.meta_app_secret,
                fb_exchange_token=token,
            )
    except GraphError:
        log.warning("long-lived token exchange failed; keeping the short-lived token")
        return token, expires_in
    new = data.get("access_token")
    if not new:
        return token, expires_in
    exp = data.get("expires_in")
    return str(new), int(exp) if exp else None


async def first_account(token: str) -> Account:
    """The Instagram account the person shared during login."""
    async with _client(token) as c:
        data = await _call(c, "GET", "/me/assigned_instagram_accounts", fields="id,username")
        accounts = data.get("data") or []
        if not accounts:
            raise GraphError(
                "No Instagram account was shared. Connect again and tick your Instagram account."
            )
        ig = accounts[0]
        try:
            prof = await _call(
                c, "GET", f"/{ig['id']}", fields="username,name,profile_picture_url,media_count"
            )
        except GraphError:
            prof = {}
    return Account(
        id=str(ig["id"]),
        username=str(prof.get("username") or ig.get("username") or ""),
        name=prof.get("name"),
        picture_url=prof.get("profile_picture_url"),
        media_count=int(prof["media_count"]) if prof.get("media_count") is not None else None,
    )


async def media_count(ig_id: str, token: str) -> int | None:
    """How many posts the account has (None if Instagram doesn't say)."""
    async with _client(token) as c:
        data = await _call(c, "GET", f"/{ig_id}", fields="media_count")
    n = data.get("media_count")
    return int(n) if n is not None else None


RECENT_POSTS = 15
MEDIA_FIELDS = "caption,media_type,media_url,thumbnail_url,timestamp,permalink"


async def profile_for_brand(ig_id: str, token: str) -> dict[str, Any]:
    """Bio, profile picture and the last 15 posts: what auto-fill and onboarding read.

    `media` holds {caption, media_type, image_url, timestamp} per post; image_url is the
    photo (or a video's cover) on Instagram's CDN, for looking at, never stored.
    """
    async with _client(token) as c:
        prof = await _call(
            c, "GET", f"/{ig_id}", fields="username,name,biography,website,profile_picture_url"
        )
        try:
            media = await _call(
                c, "GET", f"/{ig_id}/media", fields=MEDIA_FIELDS, limit=RECENT_POSTS
            )
        except GraphError:
            media = {}
    posts = (media.get("data") or [])[:RECENT_POSTS]
    prof["captions"] = [m.get("caption") for m in posts]
    prof["media"] = [
        {
            "caption": m.get("caption") or "",
            "media_type": m.get("media_type") or "IMAGE",
            # A video's cover is its thumbnail; a carousel's media_url is its first photo.
            "image_url": (
                m.get("thumbnail_url") if m.get("media_type") == "VIDEO" else m.get("media_url")
            ),
            "timestamp": m.get("timestamp"),
        }
        for m in posts
    ]
    return prof


# ---------------- other accounts (competitors) ----------------
DISCOVERY_POSTS = 12  # enough to judge an account when finding competitors
ANALYSIS_POSTS = 25  # what the insights agent reads per account
_PROFILE_FIELDS = "username,name,biography,website,followers_count,media_count,profile_picture_url"
# media_product_type says which videos are Reels; a Reel has no media_url, only its cover
# (thumbnail_url).
_POST_FIELDS = (
    "id,caption,timestamp,like_count,comments_count,media_type,media_product_type,"
    "permalink,media_url,thumbnail_url"
)


def _discovery_fields(posts: int) -> str:
    return f"{_PROFILE_FIELDS},media.limit({posts}){{{_POST_FIELDS}}}"


def _picture(m: dict[str, Any]) -> str | None:
    """A post's picture: its cover (thumbnail_url) for videos and reels, else media_url."""
    if m.get("media_type") == "VIDEO" or m.get("media_product_type") == "REELS":
        return m.get("thumbnail_url") or None
    return m.get("media_url") or m.get("thumbnail_url") or None


def post_format(media_type: str | None, product_type: str | None) -> str:
    """'reel', 'carousel', 'video' or 'photo', from Meta's two type fields."""
    if product_type == "REELS":
        return "reel"
    return {"CAROUSEL_ALBUM": "carousel", "VIDEO": "video"}.get(media_type or "", "photo")


_USERNAME = re.compile(r"^[a-z0-9._]{1,30}$")


def clean_username(text: str) -> str | None:
    """'@Puma', 'instagram.com/puma/' or 'puma' -> 'puma'; None if it can't be one."""
    t = text.strip().lower()
    t = re.sub(r"^(https?://)?(www\.)?instagram\.com/", "", t).split("/")[0].split("?")[0]
    t = t.removeprefix("@")
    return t if _USERNAME.match(t) and not t.startswith(".") else None


# Meta refuses every account the same way when the login lacks a permission
# (Business Discovery needs instagram_basic, instagram_manage_insights and
# pages_read_engagement).
_NO_PERMISSION = (3, 10, 200)
NO_DISCOVERY_PERMISSION = (
    "Instagram didn't allow CreatorFlow to read other accounts. Add instagram_manage_insights and "
    "pages_read_engagement to the app's Facebook Login configuration in Meta, then reconnect "
    "Instagram in Settings."
)


async def business_discovery(
    ig_id: str, token: str, username: str, *, posts: int = DISCOVERY_POSTS
) -> dict[str, Any] | None:
    """Another Business or Creator account's public profile and its last `posts` posts, read
    with Meta's Business Discovery (the connected account's own token, read-only).

    None when the account doesn't exist, is personal, or can't be read. Raises GraphError
    only when the connected account itself can't call Meta (e.g. its login expired)."""
    name = clean_username(username)
    if not name:
        return None
    async with _client(token) as c:
        try:
            data = await _call(
                c,
                "GET",
                f"/{ig_id}",
                fields=f"business_discovery.username({name}){{{_discovery_fields(posts)}}}",
            )
        except GraphError as exc:
            if exc.code in _NO_PERMISSION:
                raise GraphError(NO_DISCOVERY_PERMISSION, exc.code) from exc
            if exc.code in (190, 4, 17, 32, 613):  # login expired, or rate limited
                raise
            return None  # not found, or a personal account
    bd = data.get("business_discovery") or {}
    if not bd.get("username"):
        return None
    media = (bd.get("media") or {}).get("data") or []
    return {
        "username": str(bd["username"]).lower(),
        "name": bd.get("name") or "",
        "biography": bd.get("biography") or "",
        "website": bd.get("website") or "",
        "followers": int(bd.get("followers_count") or 0),
        "media_count": int(bd.get("media_count") or 0),
        "picture_url": bd.get("profile_picture_url"),
        "posts": [
            {
                "caption": m.get("caption") or "",
                "timestamp": m.get("timestamp"),
                # Hidden like counts are left out by Meta: None, not 0.
                "likes": m.get("like_count"),
                "comments": int(m.get("comments_count") or 0),
                "media_type": m.get("media_type") or "IMAGE",
                "format": post_format(m.get("media_type"), m.get("media_product_type")),
                "id": str(m.get("id") or ""),
                "permalink": m.get("permalink") or "",
                # A picture on Instagram's CDN, looked at, not kept: a photo or a carousel's
                # first photo, or a video's cover. For videos media_url is the MP4 itself.
                "image_url": _picture(m),
            }
            for m in media[:posts]
        ],
    }


# ---------------- posting ----------------
def caption_for(item: ContentAsset) -> str:
    p = item.current or {}
    parts = [p.get("hook"), p.get("body"), p.get("cta"), " ".join(p.get("hashtags") or [])]
    text = "\n\n".join(s.strip() for s in parts if s and s.strip())
    return text[:CAPTION_MAX]


def image_urls(item: ContentAsset) -> list[str]:
    """Public, signed links Meta downloads the post's images from (JPEG)."""
    images = sorted(item.images or [], key=lambda i: i.get("slot") or 0)[:MAX_CAROUSEL]
    base = public_base()
    return [base + signed_url(f"/api/v1/media/posts/{item.id}/{i['id']}") for i in images]


async def _wait_ready(
    c: httpx.AsyncClient, container: str, *, video: bool = False, tries: int = POLL_TRIES
) -> None:
    what = "video" if video else "image"
    for _ in range(tries):
        status = (await _call(c, "GET", f"/{container}", fields="status_code")).get("status_code")
        if status in (None, "FINISHED", "PUBLISHED"):
            return
        if status in ("ERROR", "EXPIRED"):
            raise GraphError(
                "Instagram couldn't use the video. Make the reel again and retry."
                if video
                else "Instagram couldn't use the image. Check it is a normal photo and try again."
            )
        await asyncio.sleep(REEL_POLL_S if video else POLL_S)
    raise GraphError(f"Instagram took too long to take the {what}. Try again in a minute.")


REEL_POLL_S = 5.0
REEL_POLL_TRIES = 72  # Instagram can take a few minutes to process a video
NO_PUBLIC_ADDRESS = (
    "Posting reels needs CreatorFlow's public web address (PUBLIC_BASE_URL), so Instagram "
    "can download the video. The reel stays scheduled; share it from your phone instead."
)


def reel_url(item: ContentAsset) -> str | None:
    """The public, signed link Meta downloads a reel's MP4 from (None without one)."""
    reel = item.reel
    base = public_base()
    if not reel or not base:
        return None
    return base + signed_url(
        f"/api/v1/media/reels/{reel['project_id']}/output-{reel.get('version', 1)}"
    )


async def publish_reel(ig_id: str, token: str, item: ContentAsset) -> PublishResult:
    """Reels: a REELS container from the public video link, wait until Instagram has
    processed it (status_code FINISHED), then media_publish."""
    if not item.reel:
        raise PublishError("This reel has no video yet. Make it in the Reel editor first.")
    url = reel_url(item)
    if not url:
        raise PublishError(NO_PUBLIC_ADDRESS)
    params: dict[str, Any] = {
        "media_type": "REELS",
        "video_url": url,
        "caption": caption_for(item),
        "share_to_feed": "true",
    }
    cover_time = item.reel.get("cover_time")
    if cover_time is not None:
        params["thumb_offset"] = str(int(float(cover_time) * 1000))
    try:
        async with _client(token) as c:
            made = await _call(c, "POST", f"/{ig_id}/media", **params)
            container = str(made["id"])
            await _wait_ready(c, container, video=True, tries=REEL_POLL_TRIES)
            media_id = str(
                (await _call(c, "POST", f"/{ig_id}/media_publish", creation_id=container))["id"]
            )
            try:
                link = (await _call(c, "GET", f"/{media_id}", fields="permalink")).get("permalink")
            except GraphError:
                link = None
    except GraphError as exc:
        raise PublishError(str(exc)) from exc
    return PublishResult(external_id=media_id, url=link or "https://www.instagram.com/")


async def publish(ig_id: str, token: str, item: ContentAsset) -> PublishResult:
    if item.format == "reel":
        return await publish_reel(ig_id, token, item)
    urls = image_urls(item)
    if not urls:
        raise PublishError("Instagram posts need an image. Make one first.")
    caption = caption_for(item)
    try:
        async with _client(token) as c:
            if len(urls) == 1:
                made = await _call(c, "POST", f"/{ig_id}/media", image_url=urls[0], caption=caption)
            else:
                kids = []
                for u in urls:
                    kid = await _call(
                        c, "POST", f"/{ig_id}/media", image_url=u, is_carousel_item="true"
                    )
                    kids.append(str(kid["id"]))
                for kid_id in kids:
                    await _wait_ready(c, kid_id)
                made = await _call(
                    c,
                    "POST",
                    f"/{ig_id}/media",
                    media_type="CAROUSEL",
                    children=",".join(kids),
                    caption=caption,
                )
            container = str(made["id"])
            await _wait_ready(c, container)
            media_id = str(
                (await _call(c, "POST", f"/{ig_id}/media_publish", creation_id=container))["id"]
            )
            try:
                link = (await _call(c, "GET", f"/{media_id}", fields="permalink")).get("permalink")
            except GraphError:
                link = None
    except GraphError as exc:
        raise PublishError(str(exc)) from exc
    return PublishResult(external_id=media_id, url=link or "https://www.instagram.com/")
