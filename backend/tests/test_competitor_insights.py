"""Competitor insights: code measures what followed competitors post, the model describes it
and suggests ideas, and code keeps only what real posts back up. Plus the originality check."""

import re
import uuid
from datetime import UTC, datetime, timedelta
from io import BytesIO
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from PIL import Image
from sqlalchemy import func, select

from app.ai.agents import insights as agent
from app.ai.agents.runner import run_workflow
from app.ai.guardrails.content_checks import BrandRules, validate_draft
from app.ai.guardrails.originality import copied, named
from app.ai.llm import provider
from app.ai.llm.provider import LLMResult
from app.core.db import get_sessionmaker
from app.modules.brands import autofill
from app.modules.brands.models import BrandAsset
from app.modules.competitors import insight_service
from app.modules.competitors import insights as measure
from app.modules.competitors.models import Competitor, CompetitorPost, ContentIdea
from app.modules.content.models import ContentAsset
from app.modules.content.schemas import DraftPayload
from app.modules.integrations import crypto, instagram
from app.modules.integrations.models import SocialAccount
from app.modules.workflows.models import WorkflowStep
from app.modules.workspaces.models import Role
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member

API = "/api/v1"
TOKEN = "IGTOKEN-SECRET-789"
NOW = datetime.now(UTC)
COPY_ME = "Lace up and chase the sunrise with the lightest trail shoe we have ever built"


def stamp(days: float) -> str:
    return (NOW - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S+0000")


def post(i: int, fmt: str, likes: int, caption: str, days: float) -> dict[str, Any]:
    media_type = {"reel": "VIDEO", "carousel": "CAROUSEL_ALBUM", "photo": "IMAGE"}[fmt]
    return {
        "id": f"m{i}",
        "caption": caption,
        "timestamp": stamp(days),
        "like_count": likes,
        "comments_count": 10,
        "media_type": media_type,
        "media_product_type": "REELS" if fmt == "reel" else "FEED",
        "permalink": f"https://www.instagram.com/p/{i}/",
        **(
            {"media_url": f"https://cdn.example/{i}.png"}
            if fmt != "reel"
            else {"thumbnail_url": f"https://cdn.example/{i}-cover.png"}
        ),
    }


def account(username: str, followers: int, posts: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "username": username,
        "name": username.replace(".", " ").title(),
        "biography": "",
        "website": "",
        "followers_count": followers,
        "media_count": 100,
        "profile_picture_url": None,
        "media": {"data": posts},
    }


ACCOUNTS = {
    # Us: one photo a week, no questions.
    "loopy.knots": account(
        "loopy.knots",
        2000,
        [post(100 + i, "photo", 50, "New trail shoes are in the shop", 7 * i) for i in range(6)],
    ),
    # Reels do far better than photos; most captions ask a question.
    "rival.one": account(
        "rival.one",
        50_000,
        [
            post(1, "reel", 3000, f"{COPY_ME}. Who is running this weekend?", 0),
            post(2, "reel", 2600, "Race day with our athletes. Ready?", 1),
            post(3, "photo", 400, "New colourway drops Friday?", 2),
            post(4, "reel", 2800, "Behind the scenes at the shoot. Guess where?", 3),
            *(post(10 + i, "photo", 300, "Shop the collection", 4 + i) for i in range(6)),
        ],
    ),
    # Carousels do best here, reels second.
    "rival.two": account(
        "rival.two",
        20_000,
        [
            post(20, "carousel", 900, "5 ways to pick a running shoe", 0),
            post(21, "carousel", 850, "How to lace for long runs", 1),
            post(22, "reel", 700, "Morning miles", 2),
            post(23, "reel", 650, "Trail test", 3),
            *(post(30 + i, "photo", 200, "In stock now", 4 + i) for i in range(4)),
        ],
    ),
}


class Graph:
    def __init__(self) -> None:
        self.limits: list[str] = []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        fields = req.url.params.get("fields", "")
        m = re.match(r"business_discovery\.username\(([^)]+)\)", fields)
        if not req.url.path.endswith("/1784") or not m:
            return httpx.Response(404)
        self.limits += re.findall(r"media\.limit\((\d+)\)", fields)
        acc = ACCOUNTS.get(m.group(1))
        if acc is None:
            return httpx.Response(400, json={"error": {"code": 110, "message": "Invalid user"}})
        return httpx.Response(200, json={"business_discovery": acc, "id": "1784"})


def jpeg() -> bytes:
    buf = BytesIO()
    Image.new("RGB", (40, 40), (200, 30, 30)).save(buf, "PNG")
    return buf.getvalue()


def site(req: httpx.Request) -> httpx.Response:
    if req.url.host == "cdn.example":
        return httpx.Response(200, content=jpeg(), headers={"content-type": "image/png"})
    return httpx.Response(404)


IDEAS = {
    "gaps": [
        {
            "text": "Athlete stories are their best theme; you have none",
            "usernames": ["rival.one", "stranger"],
        },
    ],
    "ideas": [
        {
            "title": "Race-day stories from customers",
            "format": "social_caption",
            "hook": "Your first trail race, in one photo",
            "brief": "Share a customer's first trail race wearing our shoe, in their words.",
            "product": "trail runner",
            "why": "Race-day reels were rival.one's best posts",
            "evidence": [
                {"username": "@rival.one", "post": 2},
                {"username": "rival.one", "post": 99},
            ],
        },
        {
            "title": "Better than Rival One",
            "format": "social_caption",
            "hook": "Why we beat them",
            "brief": "Compare our shoe with the one rival.one sells, point by point.",
            "product": "",
            "why": "-",
            "evidence": [{"username": "rival.one", "post": 1}],
        },
        {
            "title": "Made-up proof",
            "format": "social_caption",
            "hook": "x",
            "brief": "An idea whose evidence points at a post that doesn't exist.",
            "product": "",
            "why": "-",
            "evidence": [{"username": "rival.one", "post": 42}],
        },
        {
            "title": "A video script",
            "format": "video_script",
            "hook": "x",
            "brief": "Formats outside Instagram posts we make are dropped.",
            "product": "",
            "why": "-",
            "evidence": [{"username": "rival.two", "post": 1}],
        },
        {
            "title": "How to lace for long runs, our way",
            "format": "carousel_outline",
            "hook": "Five lacing tricks for comfy long runs",
            "brief": "A carousel with five lacing tips for long runs, one per slide, in our voice.",
            "product": "Something we don't sell",
            "why": "How-to carousels did best for rival.two",
            "evidence": [{"username": "rival.two", "post": 2}],
        },
    ],
}


MOVES = {
    "moves": [
        {
            "username": "rival.one",
            "kind": "ambassador",
            "headline": "Signed sprinter Asha Rao",
            "detail": "Rival One signed sprinter Asha Rao as its ambassador in October 2026.",
            "date": "2026-10",
            "facts": [1],
            "post": 0,
            "for_you": "Sign a rising local runner as the face of your trail range.",
        },
        {
            "username": "@rival.two",
            "kind": "launch",
            "headline": "Launched a lacing guide series",
            "detail": "Rival Two started a how-to series on lacing.",
            "date": "",
            "facts": [],
            "post": 2,
            "for_you": "Start your own care-and-fit tips series.",
        },
        {
            "username": "rival.one",
            "kind": "event",
            "headline": "Hosted a moon marathon",
            "detail": "Nothing anywhere says this happened.",
            "date": "",
            "facts": [7],
            "post": 0,
            "for_you": "-",
        },
        {
            "username": "rival.two",
            "kind": "campaign",
            "headline": "An old campaign",
            "detail": "A campaign from long ago.",
            "date": "2024-01",
            "facts": [],
            "post": 2,
            "for_you": "-",
        },
        {
            "username": "stranger",
            "kind": "launch",
            "headline": "Someone we don't follow",
            "detail": "Not a competitor we follow.",
            "date": "",
            "facts": [],
            "post": 1,
            "for_you": "-",
        },
    ]
}
SOURCES = [{"url": "https://news.example/asha-rao", "title": "news.example"}]
SUPPORT = [
    {
        "text": "In October 2026 Rival One signed the sprinter Asha Rao as its new ambassador.",
        "sources": [0],
    },
    {"text": "This sentence has no source.", "sources": []},
]
MADE_UP = {
    "username": "rival.one",
    "kind": "store",
    "headline": "Opened a flagship store in Paris",
    "detail": "Rival One opened a huge flagship store on the Champs-Elysees.",
    "date": "",
    "facts": [1],
    "post": 0,
    "for_you": "-",
}
MOVES["moves"].append(MADE_UP)
DRAFT = {
    "hook": "Your first trail race, in one photo",
    "body": "Tell us about your first race in our Trail Runner X1. We'll share the best ones.",
    "cta": "Share yours below.",
    "hashtags": ["#TrailRunning"],
    "visual_brief": "A runner crossing a dusty finish line at sunrise.",
    "alt_text": "A runner crossing a finish line.",
    "slides": [
        {"heading": f"Tip {n}", "text": f"Lacing tip number {n}.", "visual_note": "Close-up"}
        for n in range(1, 6)
    ],
    "sources_used": [],
    "assumptions": [],
}


class InsightLLM:
    model_name = "insight-llm"

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def generate_json(
        self,
        *,
        system: str,
        user: str,
        schema: dict[str, Any],
        temperature: float = 0.2,
        max_tokens: int = 1024,
        images: list[tuple[bytes, str]] | None = None,
        web_search: bool = False,
    ) -> LLMResult:
        self.calls.append(
            {"system": system, "user": user, "images": len(images or []), "web": web_search}
        )
        if system == agent.NEWS_SYSTEM:  # plain text, with Google's sources
            return LLMResult(
                data={"text": f"### Rival One\n{SUPPORT[0]['text']} This sentence has no source."},
                model=self.model_name,
                tokens_in=300,
                tokens_out=200,
                latency_ms=2,
                web_sources=SOURCES,
                web_support=SUPPORT,
            )
        if system == agent.MOVES_SYSTEM:
            return LLMResult(
                data=MOVES, model=self.model_name, tokens_in=300, tokens_out=200, latency_ms=2
            )
        if system not in (agent.DESCRIBE_SYSTEM, agent.IDEAS_SYSTEM):  # the writer
            first = "broke these rules" not in user and "Race-day" in user
            body = f"{COPY_ME}. Show us your race." if first else DRAFT["body"]
            return LLMResult(
                data={**DRAFT, "body": body},
                model=self.model_name,
                tokens_in=300,
                tokens_out=200,
                latency_ms=2,
            )
        if system == agent.DESCRIBE_SYSTEM:
            data: dict[str, Any] = {
                "themes": [
                    {"text": "Athlete and race-day stories", "posts": [1, 2]},
                    {"text": "Something no post shows", "posts": [99]},
                ],
                "hooks": [{"text": "Ends with a question to the reader", "posts": [1, 3]}],
                "tone": "Bold and upbeat",
                "offers": [],
                "visual_style": "Bright outdoor shots",
            }
        else:
            data = IDEAS
        return LLMResult(
            data=data, model=self.model_name, tokens_in=300, tokens_out=200, latency_ms=2
        )


@pytest.fixture
def web() -> Any:
    async def resolve(host: str) -> list[str]:
        return ["93.184.216.34"]

    autofill.set_test_hooks(httpx.MockTransport(site), resolve)
    yield
    autofill.set_test_hooks(None, None)
    instagram.set_transport(None)
    provider.set_llm(None)


async def setup(acct: Account, graph: Graph, *, connect: bool = True) -> dict[str, uuid.UUID]:
    """A connected Instagram account, a product, and followed competitors."""
    instagram.set_transport(httpx.MockTransport(graph))
    ws, brand = uuid.UUID(acct.workspace_id), uuid.UUID(acct.brand_id)
    ids: dict[str, uuid.UUID] = {}
    async with get_sessionmaker()() as s:
        if connect:
            s.add(
                SocialAccount(
                    workspace_id=ws,
                    platform="instagram",
                    external_id="1784",
                    username="loopy.knots",
                    token_enc=crypto.encrypt(TOKEN),
                )
            )
        s.add(
            BrandAsset(
                workspace_id=ws,
                brand_id=brand,
                kind="product",
                name="Trail Runner X1",
                storage_key="k",
                thumb_key="t",
                mime_type="image/png",
                width=1,
                height=1,
                size_bytes=1,
            )
        )
        for name, status in (
            ("rival.one", "tracked"),
            ("rival.two", "tracked"),
            ("rival.three", "suggested"),
        ):
            c = Competitor(
                workspace_id=ws,
                brand_id=brand,
                key=name,
                username=name,
                name=name.replace(".", " ").title(),
                status=status,
                score=80,
            )
            s.add(c)
            await s.flush()
            ids[name] = c.id
        await s.commit()
    return ids


async def analyse(client: AsyncClient, acct: Account, fakes: FakePool) -> str:
    res = await client.post(
        f"{API}/brands/{acct.brand_id}/competitors/analyse", headers=acct.headers
    )
    assert res.status_code == 202, res.text
    fn, args, _ = fakes.calls[-1]
    assert fn == "run_workflow_job"
    return await run_workflow(uuid.UUID(args[0]))


async def get_insights(client: AsyncClient, acct: Account, headers: Any = None) -> dict[str, Any]:
    res = await client.get(
        f"{API}/brands/{acct.brand_id}/competitors/insights", headers=headers or acct.headers
    )
    assert res.status_code == 200, res.text
    data: dict[str, Any] = res.json()
    return data


# ---------------- the numbers ----------------
def test_measure_counts_rhythm_formats_and_top_posts() -> None:
    acc = instagram_shape(ACCOUNTS["rival.one"])
    s = measure.measure(acc)
    assert s["posts"] == 10 and s["followers"] == 50_000
    assert s["posts_per_week"] == pytest.approx(7.0, abs=0.1)  # one a day
    assert s["best_format"] == "reel"
    assert s["formats"]["reel"]["count"] == 3 and s["formats"]["reel"]["relative"] > 2
    assert s["formats"]["photo"]["relative"] < 1
    assert [p["n"] for p in s["top"][:3]] == [1, 4, 2]  # by engagement vs their average
    assert s["question_share"] == 0.4
    assert len(s["top"]) == measure.KEEP_POSTS


def instagram_shape(acc: dict[str, Any]) -> dict[str, Any]:
    """An account as business_discovery() returns it."""
    return {
        "followers": acc["followers_count"],
        "posts": [
            {
                "caption": m["caption"],
                "timestamp": m["timestamp"],
                "likes": m["like_count"],
                "comments": m["comments_count"],
                "format": instagram.post_format(m["media_type"], m["media_product_type"]),
                "id": m["id"],
                "permalink": m["permalink"],
                "image_url": m.get("media_url"),
            }
            for m in acc["media"]["data"]
        ],
    }


def test_gaps_come_from_the_numbers() -> None:
    ours = measure.measure(instagram_shape(ACCOUNTS["loopy.knots"]))
    theirs = {u: measure.measure(instagram_shape(ACCOUNTS[u])) for u in ("rival.one", "rival.two")}
    texts = [g["text"] for g in measure.gaps(ours, theirs)]
    assert any(
        t.startswith("Your competitors post about 7 times a week; you post 1") for t in texts
    )
    assert any(
        t.startswith("Reels do best for 1 of 2") or t.startswith("Carousels do best") for t in texts
    )
    assert measure.gaps(ours, {}) == []


# ---------------- the agent, end to end ----------------
async def test_analysis_measures_describes_and_suggests_backed_ideas(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    graph = Graph()
    ids = await setup(alice, graph)
    llm = InsightLLM()
    provider.set_llm(llm)

    assert await analyse(client, alice, fakes) == "completed"
    data = await get_insights(client, alice)

    # Only the followed competitors, each with its numbers and what the model saw.
    by_user = {c["username"]: c for c in data["competitors"]}
    assert set(by_user) == {"rival.one", "rival.two"}
    one = by_user["rival.one"]
    assert one["stats"]["best_format"] == "reel" and one["stats"]["posts"] == 10
    assert one["stats"]["top"][0]["permalink"] == "https://www.instagram.com/p/1/"
    assert len(one["stats"]["top"][0]["caption"]) <= insight_service.EXCERPT
    # A point the posts don't back up is dropped.
    assert [t["text"] for t in one["themes"]] == ["Athlete and race-day stories"]
    assert one["visual_style"] == "Bright outdoor shots"  # reels show their cover
    # Our own copy of each top post's picture, behind a signed link.
    pic = one["stats"]["top"][0]["image_url"]
    assert pic.startswith("/api/v1/media/competitor-posts/") and "sig=" in pic
    assert (await client.get(pic)).status_code == 200
    assert data["own"]["username"] == "loopy.knots" and data["own"]["stats"]["posts"] == 6

    # Gaps: from the numbers, then from the model (unknown accounts filtered out).
    gap_texts = [g["text"] for g in data["gaps"]]
    assert any("times a week" in t for t in gap_texts)
    theme_gap = next(g for g in data["gaps"] if g["text"].startswith("Athlete stories"))
    assert theme_gap["usernames"] == ["rival.one"]

    # Ideas: backed by real posts, about our products, naming no competitor.
    ideas = {i["title"]: i for i in data["ideas"]}
    assert set(ideas) == {"Race-day stories from customers", "How to lace for long runs, our way"}
    race = ideas["Race-day stories from customers"]
    assert race["product_name"] == "Trail Runner X1" and race["product_id"]
    assert race["evidence"] == [
        {
            "username": "rival.one",
            "permalink": "https://www.instagram.com/p/2/",
            "text": "@rival.one: a reel at 2.4× their usual engagement",  # noqa: RUF001
        }
    ]
    lace = ideas["How to lace for long runs, our way"]
    assert lace["format"] == "carousel_outline" and lace["product_id"] is None
    assert all(i["status"] == "new" for i in data["ideas"])
    assert data["stale"] is False and data["next_analysis_at"] is not None

    # 25 posts per account were asked for; the describe calls saw the top posts' images.
    assert set(graph.limits) == {"25"}
    describe = [c for c in llm.calls if c["system"] == agent.DESCRIBE_SYSTEM]
    assert len(describe) == 2
    assert [c["images"] for c in describe] == [3, 3]  # the 3 best posts each, reels too

    # Moves: kept only when a Google result or one of their posts backs them.
    moves = {m["headline"]: m for m in data["moves"]}
    assert set(moves) == {"Signed sprinter Asha Rao", "Launched a lacing guide series"}
    asha = moves["Signed sprinter Asha Rao"]
    assert asha["kind"] == "ambassador" and asha["date"] == "2026-10"
    assert asha["sources"] == SOURCES and asha["post"] is None
    assert asha["for_you"].startswith("Sign a rising local runner")
    lacing = moves["Launched a lacing guide series"]
    assert lacing["username"] == "rival.two" and lacing["sources"] == []
    assert lacing["post"] == {"n": 2, "permalink": "https://www.instagram.com/p/21/"}
    # Google is asked a plain question; only the facts it backs reach the second call.
    news = [c for c in llm.calls if c["system"] == agent.NEWS_SYSTEM]
    assert [c["web"] for c in news] == [True]
    assert "Rival One (Instagram @rival.one)" in news[0]["user"]
    structure = [c for c in llm.calls if c["system"] == agent.MOVES_SYSTEM]
    assert [c["web"] for c in structure] == [False]
    assert "F1. (Rival One) In October 2026 Rival One signed" in structure[0]["user"]
    assert "no source" not in structure[0]["user"]

    # Ready-made posts for the best ideas: written, checked, rewritten once when they copy.
    assert [i["title"] for i in data["ideas"]] == [
        "Race-day stories from customers",
        "How to lace for long runs, our way",
    ]
    ready = race["draft"]
    assert ready["payload"]["body"] == DRAFT["body"] and ready["validation"]["errors"] == []
    assert race["content_id"] is None  # nothing in Content until someone picks it
    assert lace["draft"]["payload"]["slides"]
    writer = [
        c
        for c in llm.calls
        if c["system"]
        not in (agent.DESCRIBE_SYSTEM, agent.IDEAS_SYSTEM, agent.NEWS_SYSTEM, agent.MOVES_SYSTEM)
    ]
    assert len(writer) == 3  # one rewrite: the first race-day draft copied a caption
    assert sum("broke these rules" in c["user"] for c in writer) == 1
    content = await client.get(f"{API}/content", headers=alice.headers)
    assert content.json()["items"] == []
    assert TOKEN not in str(llm.calls)

    async with get_sessionmaker()() as s:
        stored = await s.scalar(select(func.count()).select_from(CompetitorPost))
        steps = (
            await s.scalars(
                select(WorkflowStep.node).where(WorkflowStep.run_id == uuid.UUID(data["run"]["id"]))
            )
        ).all()
    assert stored == 2 * measure.KEEP_POSTS
    assert list(steps) == [
        "load_insights",
        "read_posts",
        "measure_posts",
        "describe_posts",
        "find_moves",
        "suggest_ideas",
        "write_drafts",
        "save_insights",
    ]
    del ids


async def test_analyse_rules_and_ideas_kept_across_runs(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    url = f"{API}/brands/{alice.brand_id}/competitors"
    # Instagram first.
    await setup(alice, Graph(), connect=False)
    res = await client.post(f"{url}/analyse", headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "instagram_needed"
    async with get_sessionmaker()() as s:
        s.add(
            SocialAccount(
                workspace_id=uuid.UUID(alice.workspace_id),
                platform="instagram",
                external_id="1784",
                username="loopy.knots",
                token_enc=crypto.encrypt(TOKEN),
            )
        )
        await s.commit()
    provider.set_llm(InsightLLM())
    assert await analyse(client, alice, fakes) == "completed"

    # Not again straight away...
    res = await client.post(f"{url}/analyse", headers=alice.headers)
    assert res.status_code == 429 and res.json()["error"]["code"] == "too_soon"

    # ...unless the followed list changed. A used idea survives the new run.
    data = await get_insights(client, alice)
    used = data["ideas"][0]["id"]
    res = await client.patch(f"{url}/ideas/{used}", json={"status": "used"}, headers=alice.headers)
    assert res.status_code == 200 and res.json()["status"] == "used"
    three = next(
        c
        for c in (await client.get(url, headers=alice.headers)).json()["items"]
        if c["username"] == "rival.three"
    )
    await client.patch(f"{url}/{three['id']}", json={"status": "tracked"}, headers=alice.headers)
    assert (await get_insights(client, alice))["stale"] is True
    assert await analyse(client, alice, fakes) == "completed"  # rival.three can't be read
    data = await get_insights(client, alice)
    statuses = sorted(i["status"] for i in data["ideas"])
    assert statuses == ["new", "new", "used"]
    assert {c["username"] for c in data["competitors"]} == {"rival.one", "rival.two"}

    # Nothing followed: a clear message.
    async with get_sessionmaker()() as s:
        for c in await s.scalars(select(Competitor)):
            c.status = "suggested"
        await s.commit()
    res = await client.post(f"{url}/analyse", headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "nothing_followed"


async def test_roles(
    client: AsyncClient, alice: Account, bob: Account, fakes: FakePool, web: Any
) -> None:
    url = f"{API}/brands/{alice.brand_id}/competitors"
    await setup(alice, Graph())
    provider.set_llm(InsightLLM())
    assert await analyse(client, alice, fakes) == "completed"
    idea = (await get_insights(client, alice))["ideas"][0]["id"]

    assert (await client.get(f"{url}/insights", headers=bob.headers)).status_code == 404
    await add_member(alice, bob, Role.editor)
    editor = as_member(bob, alice)
    assert (await get_insights(client, alice, editor))["ideas"]  # editors use ideas
    res = await client.patch(f"{url}/ideas/{idea}", json={"status": "used"}, headers=editor)
    assert res.status_code == 200
    assert (await client.post(f"{url}/analyse", headers=editor)).status_code == 403


async def test_reviewers_dont_see_insights(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.reviewer)
    res = await client.get(
        f"{API}/brands/{alice.brand_id}/competitors/insights", headers=as_member(bob, alice)
    )
    assert res.status_code == 403


# ---------------- originality ----------------
def test_copied_words_and_rewordings_are_caught() -> None:
    caption = f"{COPY_ME}. Who is running this weekend? #trail"
    assert copied(f"Big news! {COPY_ME.lower()}!", caption) is not None
    reworded = "lace up and chase the sunrise with the lightest trail shoe ever built by us"
    assert copied(reworded, caption) is not None
    assert copied("Our new trail shoe is light, comfy and made for early runs.", caption) is None
    assert copied("Short", caption) is None
    names = [("rival.one", "Rival One")]
    assert named("Better than Rival One!", names) == "Rival One"
    assert named("Thanks @rival.one", names) == "@rival.one"
    assert named("Rivalry week is here", names) is None


async def test_drafts_copying_a_competitor_are_blocked(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    await setup(alice, Graph())
    provider.set_llm(InsightLLM())
    assert await analyse(client, alice, fakes) == "completed"
    async with get_sessionmaker()() as s:
        originals = await insight_service.originals(
            s, uuid.UUID(alice.workspace_id), uuid.UUID(alice.brand_id)
        )
    rules = BrandRules([], [], "")

    def check(body: str) -> tuple[list[str], list[str]]:
        r = validate_draft(
            DraftPayload(hook="New in", body=body, cta="Shop now", hashtags=[], visual_brief=""),
            fmt="social_caption",
            platform="instagram",
            rules=rules,
            originals=originals,
        )
        return [e.code for e in r.errors], [w.code for w in r.warnings]

    errors, _ = check(f"{COPY_ME}. Shop the new drop.")
    assert "copies_competitor" in errors
    _, warnings = check("Lighter than anything Rival Two makes.")
    assert "names_competitor" in warnings
    errors, warnings = check("Our new trail shoe is light and comfy for early runs.")
    assert "copies_competitor" not in errors and "names_competitor" not in warnings


async def test_old_captions_are_purged(client: AsyncClient, alice: Account) -> None:
    ids = await setup(alice, Graph())
    async with get_sessionmaker()() as s:
        for days, mid in ((40, "old"), (1, "new")):
            s.add(
                CompetitorPost(
                    workspace_id=uuid.UUID(alice.workspace_id),
                    brand_id=uuid.UUID(alice.brand_id),
                    competitor_id=ids["rival.one"],
                    media_id=mid,
                    caption="x",
                    created_at=NOW - timedelta(days=days),
                )
            )
        await s.commit()
        assert await insight_service.purge_old_posts(s) == 1
        left = (await s.scalars(select(CompetitorPost.media_id))).all()
    assert left == ["new"]
    async with get_sessionmaker()() as s:
        assert await s.scalar(select(func.count()).select_from(ContentIdea)) == 0


async def test_picking_a_ready_made_post_puts_it_in_content(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    await setup(alice, Graph())
    provider.set_llm(InsightLLM())
    assert await analyse(client, alice, fakes) == "completed"
    race = next(i for i in (await get_insights(client, alice))["ideas"] if i["rank"] == 0)
    url = f"{API}/brands/{alice.brand_id}/competitors/ideas/{race['id']}/use"

    res = await client.post(url, headers=alice.headers)
    assert res.status_code == 201, res.text
    cid = res.json()["content_id"]
    assert fakes.calls[-1][0] == "illustrate_job" and fakes.calls[-1][1][0] == cid
    post = (await client.get(f"{API}/content/{cid}", headers=alice.headers)).json()
    assert post["status"] == "draft" and post["format"] == "social_caption"
    assert post["current"]["body"] == race["draft"]["payload"]["body"]
    async with get_sessionmaker()() as s:
        asset = await s.get(ContentAsset, uuid.UUID(cid))
        assert asset is not None and asset.brief["product_id"] == race["product_id"]
        assert asset.brief["image_pending"] is True

    # Picking it again gives the same post; the idea shows it was used.
    assert (await client.post(url, headers=alice.headers)).json()["content_id"] == cid
    again = next(i for i in (await get_insights(client, alice))["ideas"] if i["id"] == race["id"])
    assert again["status"] == "used" and again["content_id"] == cid

    # An idea without a ready-made post goes through the Studio instead.
    async with get_sessionmaker()() as s:
        idea = await s.get(ContentIdea, uuid.UUID(race["id"]))
        assert idea is not None
        idea.draft, idea.content_id = None, None
        await s.commit()
    res = await client.post(url, headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "no_draft"


async def test_the_analysis_runs_again_by_itself_every_week(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    await setup(alice, Graph())
    provider.set_llm(InsightLLM())
    # Never analysed: the daily check starts one, and the team hears when it's ready.
    assert await insight_service.start_due_analyses() == 1
    fn, args, _ = fakes.calls[-1]
    assert fn == "run_workflow_job"
    assert await run_workflow(uuid.UUID(args[0])) == "completed"
    notes = (await client.get(f"{API}/notifications", headers=alice.headers)).json()["items"]
    assert any("ready-made posts" in n["message"] for n in notes)
    assert (await get_insights(client, alice))["auto_every_days"] == 7

    # Analysed this week: nothing to do. A week later: again.
    assert await insight_service.start_due_analyses() == 0
    later = datetime.now(UTC) + timedelta(days=8)
    assert await insight_service.start_due_analyses(later) == 1
