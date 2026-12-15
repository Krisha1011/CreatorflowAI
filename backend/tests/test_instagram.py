"""Instagram (Meta Unified login): connect, auto-post at the scheduled time, post now.
Meta's Graph API is faked with an httpx MockTransport; nothing leaves the machine."""

import uuid
from datetime import timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.modules.content.models import ContentAsset
from app.modules.integrations import instagram
from app.modules.integrations.models import SocialAccount
from app.modules.publishing.publisher import HandoffPublisher, set_publisher
from app.modules.publishing.service import publish_due
from app.modules.workspaces.models import Role
from tests.conftest import Account
from tests.test_brands import add_member, as_member
from tests.test_publishing import NOW, approved_post, make_due, slot

API = "/api/v1"
PUBLIC = "https://cf-test.ngrok-free.dev"


class FakeGraph:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, dict[str, Any]]] = []
        self.fail_publish: str | None = None
        self.accounts: list[dict[str, str]] = [{"id": "1784", "username": "violet.studio"}]

    def __call__(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path.removeprefix("/v27.0")
        if req.method == "GET":
            params = dict(req.url.params)
        else:
            params = {k: v[0] for k, v in parse_qs(req.content.decode()).items()}
        self.calls.append((req.method, path, params))
        auth = req.headers.get("authorization", "")
        if path == "/oauth/access_token" and params.get("grant_type") == "fb_exchange_token":
            # The short login token is swapped for a long-lived one (about 60 days).
            assert params["fb_exchange_token"] == "SUAT-123"
            return httpx.Response(200, json={"access_token": "SUAT-123", "expires_in": 5_184_000})
        if path == "/oauth/access_token":
            assert params["code"] == "good-code" and params["client_secret"] == "app-secret"
            return httpx.Response(200, json={"access_token": "SUAT-123", "token_type": "bearer"})
        assert auth == "Bearer SUAT-123", "every Graph call carries the token in a header"
        if path == "/me/assigned_instagram_accounts":
            return httpx.Response(200, json={"data": self.accounts})
        if path == "/1784" and req.method == "GET":
            return httpx.Response(
                200,
                json={
                    "username": "violet.studio",
                    "name": "Violet",
                    "profile_picture_url": "https://x/p.jpg",
                    "media_count": 42,
                },
            )
        if path == "/1784/media":
            if "children" in params:
                return httpx.Response(200, json={"id": "carousel-1"})
            return httpx.Response(200, json={"id": f"cont-{len(self.calls)}"})
        if path.startswith("/cont-") or path == "/carousel-1":
            return httpx.Response(200, json={"status_code": "FINISHED"})
        if path == "/1784/media_publish":
            if self.fail_publish:
                return httpx.Response(
                    400,
                    json={
                        "error": {
                            "message": "raw",
                            "error_user_msg": self.fail_publish,
                            "code": 9004,
                        }
                    },
                )
            return httpx.Response(200, json={"id": "media-9"})
        if path == "/media-9":
            return httpx.Response(200, json={"permalink": "https://www.instagram.com/p/ABC/"})
        return httpx.Response(404, json={"error": {"message": f"unexpected {path}"}})


@pytest.fixture
def graph(monkeypatch: pytest.MonkeyPatch) -> Any:
    s = get_settings()
    monkeypatch.setattr(s, "meta_app_id", "app-id")
    monkeypatch.setattr(s, "meta_app_secret", "app-secret")
    monkeypatch.setattr(s, "meta_login_config_id", "cfg-1")
    monkeypatch.setattr(s, "public_base_url", PUBLIC)
    monkeypatch.setattr(instagram, "POLL_S", 0)
    fake = FakeGraph()
    instagram.set_transport(httpx.MockTransport(fake))
    yield fake
    instagram.set_transport(None)
    set_publisher(None)


async def connect(client: AsyncClient, acct: Account, code: str = "good-code") -> httpx.Response:
    res = await client.post(
        f"{API}/integrations/instagram/connect",
        json={"back_to": PUBLIC},
        headers=acct.headers,
    )
    assert res.status_code == 200
    url = urlparse(res.json()["url"])
    q = parse_qs(url.query)
    assert url.netloc == "www.facebook.com" and q["config_id"] == ["cfg-1"]
    assert q["redirect_uri"] == [f"{PUBLIC}/api/v1/integrations/instagram/callback"]
    return await client.get(
        f"{API}/integrations/instagram/callback",
        params={"code": code, "state": q["state"][0]},
    )


async def test_hidden_until_the_server_has_meta_keys(client: AsyncClient, alice: Account) -> None:
    res = (await client.get(f"{API}/integrations", headers=alice.headers)).json()
    assert res["instagram"] == {"available": False, "account": None}
    res = await client.post(f"{API}/integrations/instagram/connect", headers=alice.headers)
    assert res.status_code == 409


async def test_connects_and_keeps_the_token_secret(
    client: AsyncClient, alice: Account, graph: FakeGraph
) -> None:
    back = await connect(client, alice)
    assert back.status_code == 303
    assert back.headers["location"] == f"{PUBLIC}/settings?instagram=connected"
    res = (await client.get(f"{API}/integrations", headers=alice.headers)).json()
    assert res["instagram"]["available"] is True
    assert res["instagram"]["account"]["username"] == "violet.studio"
    assert "SUAT" not in str(res)
    async with get_sessionmaker()() as s:
        row = await s.scalar(select(SocialAccount))
        assert row is not None and "SUAT" not in row.token_enc  # encrypted at rest
        assert row.token_expires_at is not None  # the long-lived token's ~60 days
        assert row.media_count == 42  # onboarding asks nothing when there are enough posts

    assert (
        await client.delete(f"{API}/integrations/instagram", headers=alice.headers)
    ).status_code == 204
    res = (await client.get(f"{API}/integrations", headers=alice.headers)).json()
    assert res["instagram"]["account"] is None


async def test_bad_state_cancel_and_no_account(
    client: AsyncClient, alice: Account, graph: FakeGraph
) -> None:
    res = await client.get(
        f"{API}/integrations/instagram/callback", params={"code": "x", "state": "forged.sig"}
    )
    assert res.status_code == 303 and "instagram=error" in res.headers["location"]
    graph.accounts = []
    res = await connect(client, alice)
    assert "instagram=error" in res.headers["location"]
    assert "No+Instagram+account" in res.headers["location"]


async def test_only_owners_connect(client: AsyncClient, alice: Account, bob: Account) -> None:
    await add_member(alice, bob, Role.editor)
    res = await client.post(f"{API}/integrations/instagram/connect", headers=as_member(bob, alice))
    assert res.status_code == 403


async def test_scheduled_post_goes_out_by_itself(
    client: AsyncClient, alice: Account, graph: FakeGraph
) -> None:
    set_publisher(HandoffPublisher())
    await connect(client, alice)
    post = await approved_post(client, alice)
    url = f"{API}/content/{post['id']}"
    await slot(client, alice, post["id"], NOW + timedelta(days=1))
    await client.post(f"{url}/schedule", headers=alice.headers)
    await make_due(post["id"])

    counts = await publish_due()
    assert counts["published"] == 1 and counts["reminded"] == 0
    done = (await client.get(url, headers=alice.headers)).json()
    assert done["status"] == "published"
    assert done["published_url"] == "https://www.instagram.com/p/ABC/"
    [create] = [c for c in graph.calls if c[1] == "/1784/media"]
    assert create[2]["image_url"].startswith(f"{PUBLIC}/api/v1/media/posts/{post['id']}/")
    assert "sig=" in create[2]["image_url"]
    assert post["current"]["hook"] in create[2]["caption"]
    notes = (await client.get(f"{API}/notifications", headers=alice.headers)).json()
    assert any("@violet.studio" in n["message"] for n in notes["items"])


async def test_post_now_and_a_refusal(
    client: AsyncClient, alice: Account, graph: FakeGraph
) -> None:
    await connect(client, alice)
    post = await approved_post(client, alice)
    graph.fail_publish = "The caption is too long"
    res = await client.post(
        f"{API}/integrations/instagram/posts/{post['id']}", headers=alice.headers
    )
    assert res.status_code == 502
    assert res.json()["error"]["message"] == "The caption is too long"
    graph.fail_publish = None
    res = await client.post(
        f"{API}/integrations/instagram/posts/{post['id']}", headers=alice.headers
    )
    assert res.status_code == 200
    assert res.json()["status"] == "published"
    assert res.json()["published_url"] == "https://www.instagram.com/p/ABC/"


async def test_post_now_never_posts_twice_with_its_scheduled_time(
    client: AsyncClient, alice: Account, graph: FakeGraph
) -> None:
    """Scheduled for now, then "Post now" pressed: it goes to Instagram once."""
    await connect(client, alice)
    post = await approved_post(client, alice)
    url = f"{API}/content/{post['id']}"
    await slot(client, alice, post["id"], NOW + timedelta(days=1))
    await client.post(f"{url}/schedule", headers=alice.headers)
    await make_due(post["id"])
    now_url = f"{API}/integrations/instagram/posts/{post['id']}"

    # While the scheduler is posting it (row locked), "Post now" waits its turn.
    async with get_sessionmaker()() as s:
        await s.execute(
            select(ContentAsset).where(ContentAsset.id == uuid.UUID(post["id"])).with_for_update()
        )
        res = await client.post(now_url, headers=alice.headers)
        assert res.status_code == 409 and res.json()["error"]["code"] == "publishing"
        await s.rollback()

    # The scheduler posts it; pressing "Post now" afterwards changes nothing.
    assert (await publish_due())["published"] == 1
    res = await client.post(now_url, headers=alice.headers)
    assert res.status_code == 200 and res.json()["status"] == "published"
    assert len([c for c in graph.calls if c[1] == "/1784/media_publish"]) == 1


async def test_reminders_still_go_out_without_a_connection(
    client: AsyncClient, alice: Account, graph: FakeGraph
) -> None:
    set_publisher(HandoffPublisher())
    post = await approved_post(client, alice)
    await slot(client, alice, post["id"], NOW + timedelta(days=1))
    await client.post(f"{API}/content/{post['id']}/schedule", headers=alice.headers)
    await make_due(post["id"])
    assert await publish_due() == {"published": 0, "failed": 0, "reminded": 1}
    assert not [c for c in graph.calls if "media" in c[1]]
    async with get_sessionmaker()() as s:
        assert await s.scalar(select(SocialAccount).where(SocialAccount.id == uuid.uuid4())) is None
