"""Brand auto-fill: read a website (or a sentence), the AI drafts the profile, the owner
confirms. The website and the AI are faked; nothing leaves the machine."""

from io import BytesIO
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from PIL import Image

from app.ai.llm import provider
from app.ai.llm.provider import FakeLLM
from app.modules.brands import autofill
from app.modules.workspaces.models import Role
from tests.conftest import Account
from tests.test_brands import add_member, as_member

API = "/api/v1"


def logo_png() -> bytes:
    img = Image.new("RGBA", (64, 64), (255, 255, 255, 0))
    for x in range(64):
        for y in range(64):
            img.putpixel((x, y), (122, 47, 181, 255) if x < 40 else (245, 166, 35, 255))
    buf = BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


HOME = b"""<!doctype html><html><head><title>Loopy Knots | Handmade crochet</title>
<meta name="description" content="Cosy handmade crochet scarves and plushies.">
<meta name="theme-color" content="#7a2fb5">
<link rel="apple-touch-icon" href="/logo.png">
<script>alert('ignored')</script></head>
<body><h1>Loopy Knots</h1><p>Every piece is hooked by hand in Pune.</p>
<a href="/pages/about">About us</a></body></html>"""

ABOUT = b"<html><body><p>Gifts for people who love slow, cosy things.</p></body></html>"

DRAFT = {
    "name": "Loopy Knots",
    "description": "Handmade crochet scarves and plushies, hooked by hand in Pune.",
    "industry": "Handmade crochet",
    "audience": ["Gift shoppers", "Cosy home lovers"],
    "voice": "Playful and energetic",
    "emoji_policy": "light",
    "words_to_use": ["handmade", "cosy"],
    "words_to_avoid": ["cheap"],
    "hashtag_policy": "3-5 hashtags, such as #crochet #handmade",
    "cta_style": "Warm invitation to DM to order",
}


class Site:
    def __init__(self) -> None:
        self.paths: list[str] = []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.paths.append(req.url.path)
        if req.url.host == "redirect.example":
            return httpx.Response(302, headers={"location": "http://internal.example/"})
        if req.url.path == "/":
            return httpx.Response(200, content=HOME, headers={"content-type": "text/html"})
        if req.url.path == "/pages/about":
            return httpx.Response(200, content=ABOUT, headers={"content-type": "text/html"})
        if req.url.path == "/logo.png":
            return httpx.Response(200, content=logo_png(), headers={"content-type": "image/png"})
        return httpx.Response(404)


@pytest.fixture
def web() -> Any:
    site = Site()

    async def resolve(host: str) -> list[str]:
        return ["10.0.0.7"] if host == "internal.example" else ["93.184.216.34"]

    autofill.set_test_hooks(httpx.MockTransport(site), resolve)
    llm = FakeLLM(data=DRAFT)
    provider.set_llm(llm)
    yield site, llm
    autofill.set_test_hooks(None, None)
    provider.set_llm(None)


async def test_reads_the_website_and_suggests_a_profile(
    client: AsyncClient, alice: Account, web: Any
) -> None:
    site, llm = web
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/autofill",
        json={"website": "loopyknots.example"},
        headers=alice.headers,
    )
    assert res.status_code == 200, res.text
    s = res.json()
    assert s["name"] == "Loopy Knots" and s["voice"] == "Playful and energetic"
    assert s["website"] == "https://loopyknots.example"
    assert s["logo_url"] == "https://loopyknots.example/logo.png"
    assert s["logo_preview"].startswith("data:image/png;base64,")
    assert s["colors"][0] == "#7a2fb5"  # theme colour first, then the logo's
    assert any(c != "#7a2fb5" for c in s["colors"][1:])
    assert s["sources"] == ["website"]
    assert site.paths == ["/", "/pages/about", "/logo.png"]
    prompt = llm.calls[0]["user"]
    assert "hooked by hand in Pune" in prompt and "slow, cosy things" in prompt
    assert "alert(" not in prompt  # scripts are not read

    # Nothing is saved until the owner confirms.
    brand = (await client.get(f"{API}/brands/{alice.brand_id}", headers=alice.headers)).json()
    assert brand["name"] != "Loopy Knots"

    # Confirming the logo saves it like an upload.
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/autofill/logo",
        json={"url": s["logo_url"]},
        headers=alice.headers,
    )
    assert res.status_code == 201 and res.json()["kind"] == "logo"


async def test_never_reaches_private_addresses(
    client: AsyncClient, alice: Account, web: Any
) -> None:
    for url in ("http://internal.example/", "http://redirect.example/", "ftp://x.example/"):
        res = await client.post(
            f"{API}/brands/{alice.brand_id}/autofill",
            json={"website": url},
            headers=alice.headers,
        )
        assert res.status_code == 422, url
        assert res.json()["error"]["code"] == "bad_source"
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/autofill/logo",
        json={"url": "http://internal.example/logo.png"},
        headers=alice.headers,
    )
    assert res.status_code == 422


async def test_a_sentence_is_enough(client: AsyncClient, alice: Account, web: Any) -> None:
    _, llm = web
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/autofill",
        json={"about": "I crochet scarves and plushies at home and sell them on Instagram."},
        headers=alice.headers,
    )
    assert res.status_code == 200
    assert res.json()["sources"] == ["description"] and res.json()["logo_url"] is None
    assert "crochet scarves" in llm.calls[0]["user"]
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/autofill", json={}, headers=alice.headers
    )
    assert res.status_code == 422


async def test_instagram_needs_a_connection(client: AsyncClient, alice: Account, web: Any) -> None:
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/autofill",
        json={"use_instagram": True},
        headers=alice.headers,
    )
    assert res.status_code == 422
    assert "Connect Instagram" in res.json()["error"]["message"]


async def test_only_owners(client: AsyncClient, alice: Account, bob: Account, web: Any) -> None:
    await add_member(alice, bob, Role.editor)
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/autofill",
        json={"about": "x"},
        headers=as_member(bob, alice),
    )
    assert res.status_code == 403
