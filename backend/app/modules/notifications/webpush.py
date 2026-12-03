"""Web Push: lock-screen notifications on phones and computers, for free.

The browser gives us a subscription (an endpoint at Google/Apple/Mozilla/Microsoft's
push service plus two keys). We encrypt each message for that browser (RFC 8291,
aes128gcm) and sign the request with our VAPID key (RFC 8292); the push service
delivers it even when CreatorFlow isn't open.
"""

import base64
import json
import os
import time
from typing import Any
from urllib.parse import urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import get_settings

# Only real push services: the server never POSTs anywhere a browser didn't get from one.
PUSH_HOSTS = (
    "fcm.googleapis.com",  # Chrome, Edge on Android, Samsung Internet
    "push.services.mozilla.com",  # Firefox
    "web.push.apple.com",  # Safari, iPhone home-screen apps
    "notify.windows.com",  # Edge on Windows
)
RECORD_SIZE = 4096
MAX_PAYLOAD = 3000


def b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def unb64u(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def allowed_endpoint(url: str) -> bool:
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    return (
        parts.scheme == "https"
        and parts.port in (None, 443)
        and any(host == h or host.endswith("." + h) for h in PUSH_HOSTS)
    )


def generate_vapid_keys() -> tuple[str, str]:
    """(public, private) as base64url: the uncompressed P-256 point and the raw scalar."""
    key = ec.generate_private_key(ec.SECP256R1())
    public = key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    private = key.private_numbers().private_value.to_bytes(32, "big")
    return b64u(public), b64u(private)


def configured() -> bool:
    s = get_settings()
    return bool(s.vapid_public_key and s.vapid_private_key)


def _hkdf(ikm: bytes, salt: bytes, info: bytes, length: int) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info).derive(ikm)


def encrypt(payload: bytes, p256dh: str, auth: str) -> bytes:
    """RFC 8291 message encryption, one aes128gcm record."""
    ua_public = unb64u(p256dh)
    auth_secret = unb64u(auth)
    receiver = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public)
    sender = ec.generate_private_key(ec.SECP256R1())
    as_public = sender.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    shared = sender.exchange(ec.ECDH(), receiver)
    ikm = _hkdf(shared, auth_secret, b"WebPush: info\x00" + ua_public + as_public, 32)
    salt = os.urandom(16)
    cek = _hkdf(ikm, salt, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf(ikm, salt, b"Content-Encoding: nonce\x00", 12)
    body = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)  # \x02 = last record
    header = salt + RECORD_SIZE.to_bytes(4, "big") + bytes([len(as_public)]) + as_public
    return header + body


def vapid_subject() -> str:
    s = get_settings()
    subject = s.vapid_subject.strip()
    if subject.startswith("mailto:") or (subject.startswith("https://") and len(subject) > 8):
        return subject
    if s.app_base_url.startswith("https://"):
        return s.app_base_url.rstrip("/")
    return "mailto:push@creatorflow.app"


def vapid_headers(endpoint: str) -> dict[str, str]:
    s = get_settings()
    parts = urlsplit(endpoint)
    private_value = int.from_bytes(unb64u(s.vapid_private_key), "big")
    key = ec.derive_private_key(private_value, ec.SECP256R1())
    token = jwt.encode(
        {
            "aud": f"{parts.scheme}://{parts.netloc}",
            "exp": int(time.time()) + 12 * 3600,
            "sub": vapid_subject(),
        },
        key,
        algorithm="ES256",
    )
    return {"Authorization": f"vapid t={token}, k={s.vapid_public_key}"}


async def send(
    client: httpx.AsyncClient,
    *,
    endpoint: str,
    p256dh: str,
    auth: str,
    message: dict[str, Any],
    ttl: int = 6 * 3600,
    urgency: str = "normal",
) -> int:
    """Deliver one message; returns the push service's HTTP status (0 = network error).
    404/410 mean the subscription is gone and should be forgotten."""
    payload = json.dumps(message, ensure_ascii=False).encode()
    if len(payload) > MAX_PAYLOAD:
        message = {**message, "body": str(message.get("body", ""))[:400]}
        payload = json.dumps(message, ensure_ascii=False).encode()
    headers = {
        **vapid_headers(endpoint),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(ttl),
        "Urgency": urgency,
    }
    try:
        res = await client.post(endpoint, content=encrypt(payload, p256dh, auth), headers=headers)
    except httpx.HTTPError:
        return 0
    return res.status_code
