"""Phone notifications (Web Push) and the morning "posting today" reminder."""

import json
import uuid
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.modules.content.models import ContentAsset
from app.modules.notifications import webpush
from app.modules.notifications.models import Notification, PushSubscription
from app.modules.notifications.push import push_pending
from app.modules.notifications.service import notify
from app.modules.publishing.service import remind_today
from app.modules.workspaces.models import Role
from tests.conftest import Account
from tests.test_brands import add_member
from tests.test_publishing import approved_post

API = "/api/v1"
FCM = "https://fcm.googleapis.com/fcm/send/abc123"


class Phone:
    """A browser's side of a push subscription: it can decrypt what we send it."""

    def __init__(self) -> None:
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.auth = b"0123456789abcdef"
        self.public = self.key.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )

    @property
    def keys(self) -> dict[str, str]:
        return {"p256dh": webpush.b64u(self.public), "auth": webpush.b64u(self.auth)}

    def decrypt(self, body: bytes) -> Any:
        """RFC 8291 receiver side, written independently of the sender code."""
        salt, keyid_len = body[:16], body[20]
        sender_public = body[21 : 21 + keyid_len]
        ciphertext = body[21 + keyid_len :]
        assert int.from_bytes(body[16:20], "big") == 4096
        sender = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), sender_public)
        shared = self.key.exchange(ec.ECDH(), sender)

        def hkdf(ikm: bytes, salt: bytes, info: bytes, n: int) -> bytes:
            return HKDF(algorithm=hashes.SHA256(), length=n, salt=salt, info=info).derive(ikm)

        ikm = hkdf(shared, self.auth, b"WebPush: info\x00" + self.public + sender_public, 32)
        cek = hkdf(ikm, salt, b"Content-Encoding: aes128gcm\x00", 16)
        nonce = hkdf(ikm, salt, b"Content-Encoding: nonce\x00", 12)
        plain = AESGCM(cek).decrypt(nonce, ciphertext, None)
        assert plain.endswith(b"\x02")
        return json.loads(plain[:-1])


@pytest.fixture
def vapid(monkeypatch: pytest.MonkeyPatch) -> str:
    public, private = webpush.generate_vapid_keys()
    monkeypatch.setattr(get_settings(), "vapid_public_key", public)
    monkeypatch.setattr(get_settings(), "vapid_private_key", private)
    monkeypatch.setattr(get_settings(), "vapid_subject", "mailto:team@example.com")
    return public


class PushService:
    """Records what reaches Google's push service; answers with `status`."""

    def __init__(self, status: int = 201) -> None:
        self.status = status
        self.requests: list[httpx.Request] = []

    def client(self) -> httpx.AsyncClient:
        def handle(request: httpx.Request) -> httpx.Response:
            self.requests.append(request)
            return httpx.Response(self.status)

        return httpx.AsyncClient(transport=httpx.MockTransport(handle))


def test_endpoint_allowlist() -> None:
    assert webpush.allowed_endpoint(FCM)
    assert webpush.allowed_endpoint("https://web.push.apple.com/QGx")
    assert webpush.allowed_endpoint("https://updates.push.services.mozilla.com/wpush/v2/x")
    assert webpush.allowed_endpoint("https://wns2-pn1p.notify.windows.com/w/?token=x")
    assert not webpush.allowed_endpoint("http://fcm.googleapis.com/fcm/send/x")
    assert not webpush.allowed_endpoint("https://fcm.googleapis.com.evil.test/x")
    assert not webpush.allowed_endpoint("https://backend:8000/api/v1/x")
    assert not webpush.allowed_endpoint("https://fcm.googleapis.com:8443/x")


async def test_phone_notifications_end_to_end(
    client: AsyncClient, alice: Account, vapid: str
) -> None:
    phone = Phone()
    url = f"{API}/notifications/push"
    status = (await client.get(url, headers=alice.headers)).json()
    assert status == {"public_key": vapid, "devices": 0}

    bad = {"endpoint": "https://example.test/hook", "keys": phone.keys}
    assert (
        await client.post(f"{url}/subscribe", json=bad, headers=alice.headers)
    ).status_code == 422
    short = {"endpoint": FCM, "keys": {**phone.keys, "auth": "abc"}}
    assert (
        await client.post(f"{url}/subscribe", json=short, headers=alice.headers)
    ).status_code == 422
    sub = {"endpoint": FCM, "keys": phone.keys}
    for _ in range(2):  # subscribing again just refreshes it
        res = await client.post(f"{url}/subscribe", json=sub, headers=alice.headers)
        assert res.status_code == 204
    assert (await client.get(url, headers=alice.headers)).json()["devices"] == 1

    # A "time to post" bell item reaches the phone, encrypted and VAPID-signed.
    async with get_sessionmaker()() as s:
        notify(
            s,
            workspace_id=uuid.UUID(alice.workspace_id),
            user_ids=[uuid.UUID(alice.user_id)],
            kind="post_due",
            message="Time to post “Rainy day” on Instagram",
            link="/content?tab=approved&open=x",
        )
        notify(  # not a pushed kind: bell only
            s,
            workspace_id=uuid.UUID(alice.workspace_id),
            user_ids=[uuid.UUID(alice.user_id)],
            kind="ingestion_ready",
            message="Your document is ready",
        )
        await s.commit()
    google = PushService()
    assert await push_pending(client=google.client()) == 1
    (req,) = google.requests
    assert str(req.url) == FCM
    assert req.headers["Content-Encoding"] == "aes128gcm"
    assert req.headers["Urgency"] == "high"
    scheme, _, rest = req.headers["Authorization"].partition(" ")
    token = rest.split(",")[0].removeprefix("t=")
    assert scheme == "vapid" and rest.endswith(f"k={vapid}")
    public = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), webpush.unb64u(vapid))
    import jwt

    claims = jwt.decode(token, public, algorithms=["ES256"], audience="https://fcm.googleapis.com")
    assert claims["sub"] == "mailto:team@example.com"
    assert phone.decrypt(req.content) == {
        "title": "Time to post",
        "body": "Time to post “Rainy day” on Instagram",
        "url": "/content?tab=approved&open=x",
        "tag": "post_due:/content?tab=approved&open=x",
    }
    # Sent once only.
    assert await push_pending(client=google.client()) == 0

    # Settings → Send a test.
    google = PushService()
    from app.modules.notifications import push

    async with get_sessionmaker()() as s:
        assert await push.send_test(s, uuid.UUID(alice.user_id), client=google.client()) == 1
    assert phone.decrypt(google.requests[0].content)["url"] == "/settings"

    # The phone turned notifications off in its own settings: the push service says 410
    # and the subscription is forgotten.
    async with get_sessionmaker()() as s:
        notify(
            s,
            workspace_id=uuid.UUID(alice.workspace_id),
            user_ids=[uuid.UUID(alice.user_id)],
            kind="review_needed",
            message="“Rainy day” needs review",
            link="/approvals",
        )
        await s.commit()
    gone = PushService(status=410)
    assert await push_pending(client=gone.client()) == 0
    assert len(gone.requests) == 1
    assert (await client.get(url, headers=alice.headers)).json()["devices"] == 0

    # Turning it off from CreatorFlow.
    await client.post(f"{url}/subscribe", json=sub, headers=alice.headers)
    res = await client.post(f"{url}/unsubscribe", json={"endpoint": FCM}, headers=alice.headers)
    assert res.status_code == 204
    assert (await client.get(url, headers=alice.headers)).json()["devices"] == 0


async def test_no_keys_means_no_phone_notifications(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "vapid_public_key", "")
    monkeypatch.setattr(get_settings(), "vapid_private_key", "")
    res = await client.get(f"{API}/notifications/push", headers=alice.headers)
    assert res.json()["public_key"] is None
    assert await push_pending(client=PushService().client()) == 0


async def schedule_at(client: AsyncClient, acct: Account, when: datetime) -> str:
    post = await approved_post(client, acct)
    async with get_sessionmaker()() as s:
        a = await s.get(ContentAsset, uuid.UUID(post["id"]))
        assert a is not None
        a.status, a.scheduled_at = "scheduled", when
        await s.commit()
    return str(post["id"])


async def test_morning_posting_today_reminder(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.editor)  # editors aren't told: only owners post
    # The workspace is on India time (UTC+5:30); the reminder goes out from 8 AM there.
    await schedule_at(client, alice, datetime(2026, 12, 10, 6, 30, tzinfo=UTC))  # 12:00 PM
    await schedule_at(client, alice, datetime(2026, 12, 10, 12, 30, tzinfo=UTC))  # 6:00 PM
    await schedule_at(client, alice, datetime(2026, 12, 11, 5, 0, tzinfo=UTC))  # tomorrow

    assert await remind_today(datetime(2026, 12, 10, 1, 30, tzinfo=UTC)) == 0  # 7:00 AM
    assert await remind_today(datetime(2026, 12, 10, 2, 30, tzinfo=UTC)) == 1  # 8:00 AM
    assert await remind_today(datetime(2026, 12, 10, 3, 0, tzinfo=UTC)) == 0  # once a day
    async with get_sessionmaker()() as s:
        (n,) = (
            await s.scalars(select(Notification).where(Notification.kind == "posts_today"))
        ).all()
    assert n.link == "/calendar"
    assert n.message.startswith("You have 2 posts to share today: “")
    assert "at 12:00 PM on Instagram" in n.message
    assert "at 6:00 PM on Instagram" in n.message

    # Next morning: tomorrow's post.
    assert await remind_today(datetime(2026, 12, 11, 2, 45, tzinfo=UTC)) == 1
    bell = (await client.get(f"{API}/notifications", headers=alice.headers)).json()
    assert any("You have 1 post to share today" in i["message"] for i in bell["items"])


async def test_subscriptions_follow_the_signed_in_person(
    client: AsyncClient, alice: Account, bob: Account, vapid: str
) -> None:
    sub = {"endpoint": FCM, "keys": Phone().keys}
    await client.post(f"{API}/notifications/push/subscribe", json=sub, headers=alice.headers)
    await client.post(f"{API}/notifications/push/subscribe", json=sub, headers=bob.headers)
    async with get_sessionmaker()() as s:
        owners = (await s.scalars(select(PushSubscription.user_id))).all()
    assert [str(u) for u in owners] == [bob.user_id]
    # Alice can't remove Bob's device.
    await client.post(
        f"{API}/notifications/push/unsubscribe", json={"endpoint": FCM}, headers=alice.headers
    )
    assert (await client.get(f"{API}/notifications/push", headers=bob.headers)).json()[
        "devices"
    ] == 1
