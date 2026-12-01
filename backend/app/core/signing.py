"""Short-lived signed links for private files, so an <img> tag can load an image
without sending the login token. The signature covers the exact path and expiry."""

import hashlib
import hmac
import time

from app.core.config import get_settings

TTL_S = 6 * 3600


def _sig(path: str, exp: int) -> str:
    key = get_settings().jwt_secret.encode()
    return hmac.new(key, f"{path}|{exp}".encode(), hashlib.sha256).hexdigest()[:32]


def signed_url(path: str, ttl_s: int = TTL_S) -> str:
    """`path` is the API path (e.g. /api/v1/media/posts/...); returns it with exp & sig."""
    # Round the expiry so the same link is reused for a while (browser cache friendly).
    exp = (int(time.time()) // 3600 + 1) * 3600 + ttl_s
    return f"{path}?exp={exp}&sig={_sig(path, exp)}"


def verify(path: str, exp: int, sig: str) -> bool:
    if exp < time.time():
        return False
    return hmac.compare_digest(_sig(path, exp), sig)
