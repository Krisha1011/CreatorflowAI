"""Competitor discovery: the model suggests names, Meta's Business Discovery checks every
account, and code picks the official account, the numbers and the labels."""

import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.ai.agents import competitors as agent
from app.ai.agents.competitor_tools import mentions, parse_names
from app.ai.agents.runner import run_workflow
from app.ai.llm import provider
from app.ai.llm.provider import LLMError, LLMResult
from app.core.db import get_sessionmaker
from app.modules.brands import autofill
from app.modules.competitors import scoring
from app.modules.competitors.models import Competitor
from app.modules.integrations import crypto, instagram
from app.modules.integrations.models import SocialAccount
from app.modules.onboarding import service as onboarding
from app.modules.onboarding.models import OnboardingSession
from app.modules.workflows.models import WorkflowRun, WorkflowStep
from app.modules.workspaces.models import Role
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member

API = "/api/v1"
TOKEN = "IGTOKEN-SECRET-456"
CROCHET = "Handmade crochet plushies and amigurumi toys, made by hand in India"


def when(days: int) -> str:
    return (datetime.now(UTC) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S+0000")


def bd(
    username: str,
    bio: str,
    followers: int,
    *,
    website: str = "",
    captions: list[str] | None = None,
    days: int = 2,
    likes: int | None = 120,
) -> dict[str, Any]:
    """An account as Business Discovery returns it."""
    caps = captions or [bio] * 3
    return {
        "username": username,
        "name": username.replace(".", " ").title(),
        "biography": bio,
        "website": website,
        "followers_count": followers,
        "media_count": 80,
        "profile_picture_url": f"https://cdn.example/{username}.png",
        "media": {
            "data": [
                {
                    "caption": c,
                    "timestamp": when(days + i),
                    **({"like_count": likes} if likes is not None else {}),
                    "comments_count": 10,
                    "media_type": "IMAGE",
                }
                for i, c in enumerate(caps)
            ]
        },
    }


ACCOUNTS = {
    # Our own account: 2,000 followers, and we mention a yarn shop.
    "loopy.knots": bd(
        "loopy.knots",
        CROCHET,
        2000,
        captions=["New bunny! Yarn from @yarnfriends", "Crochet plushies made by hand"],
    ),
    "knotty.tales": bd("knotty.tales", "Crochet plushies and amigurumi toys made in India", 3000),
    # A big brand with a main account, an India account and a fan page.
    "amigurumi.world": bd(
        "amigurumi.world",
        "Crochet amigurumi plushies and toys for the world",
        200_000,
        website="https://amigurumiworld.example",
    ),
    "amigurumi.world.india": bd(
        "amigurumi.world.india",
        "Crochet amigurumi plushies and toys, now in India",
        40_000,
        website="https://www.amigurumiworld.example/in",
    ),
    "amigurumiworld.fans": bd(
        "amigurumiworld.fans", "Fan page: crochet amigurumi plushies and toys we love", 90_000
    ),
    "yarnfriends": bd("yarnfriends", "Crochet yarn shop in India for plushies and toys", 1500),
    "sleepy.cars": bd("sleepy.cars", "Used car dealership in Pune: sedans, SUVs, loans", 5000),
    "old.yarn": bd("old.yarn", "Crochet plushies and amigurumi toys", 2500, days=200),
    "dismissed.one": bd("dismissed.one", "Crochet plushies and amigurumi toys", 2500),
}

FOUND = {
    "competitors": [
        {
            "name": "Amigurumi World",
            "website": "amigurumiworld.example",
            "instagram": ["@amigurumi.world", "amigurumi.world.india", "amigurumiworld.fans"],
            "why": "Also sells crochet amigurumi toys",
        },
        {"name": "Sleepy Cars", "website": "", "instagram": ["sleepy.cars"], "why": "-"},
        {"name": "Old Yarn", "website": "", "instagram": ["old.yarn"], "why": "-"},
        {"name": "Ghost", "website": "", "instagram": ["ghost.brand"], "why": "-"},
        {"name": "Dismissed", "website": "", "instagram": ["dismissed.one"], "why": "-"},
        {"name": "Us", "website": "", "instagram": ["loopy.knots"], "why": "-"},
    ]
}


class Graph:
    """A fake Meta Graph API that answers Business Discovery for known accounts."""

    def __init__(self, expired: bool = False, no_permission: bool = False) -> None:
        self.asked: list[str] = []
        self.auth: set[str] = set()
        self.expired = expired
        self.no_permission = no_permission

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.auth.add(req.headers.get("authorization", ""))
        m = re.match(r"business_discovery\.username\(([^)]+)\)", req.url.params.get("fields", ""))
        if req.url.path.removeprefix("/v27.0") != "/1784" or not m:
            return httpx.Response(404)
        if self.expired:
            return httpx.Response(400, json={"error": {"code": 190, "message": "expired"}})
        if self.no_permission:
            msg = "(#10) Application does not have permission for this action"
            return httpx.Response(400, json={"error": {"code": 10, "message": msg}})
        name = m.group(1)
        self.asked.append(name)
        if name not in ACCOUNTS:
            return httpx.Response(400, json={"error": {"code": 110, "message": "Invalid user"}})
        return httpx.Response(200, json={"business_discovery": ACCOUNTS[name], "id": "1784"})


class FindLLM:
    """Answers the discovery prompt; can refuse web search like a free-tier key."""

    model_name = "find-llm"

    def __init__(self, data: dict[str, Any] | None = None, no_search: bool = False) -> None:
        self.data = data or FOUND
        self.no_search = no_search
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
        self.calls.append({"system": system, "user": user, "web_search": web_search})
        if web_search and self.no_search:
            raise LLMError("LLM API error 400: Search grounding is not supported")
        return LLMResult(
            data=self.data, model=self.model_name, tokens_in=400, tokens_out=200, latency_ms=2
        )


SITES = {
    "amigurumiworld.example": b"""<!doctype html><html><head><title>Amigurumi World</title>
<script type="application/ld+json">{"sameAs": ["https://www.instagram.com/amigurumi.world/"]}
</script></head><body><p>Crochet toys.</p></body></html>""",
    "knottysite.example": b"""<!doctype html><html><head><title>Knotty Tales</title></head>
<body><a href="https://instagram.com/knotty.tales">Follow us</a></body></html>""",
    "nosocial.example": b"""<!doctype html><html><head><title>Plain Shop</title></head>
<body><p>We sell yarn.</p></body></html>""",
}


def site(req: httpx.Request) -> httpx.Response:
    body = SITES.get(req.url.host)
    if body and req.url.path in ("/", ""):
        return httpx.Response(200, content=body, headers={"content-type": "text/html"})
    return httpx.Response(404)


@pytest.fixture
def web() -> Any:
    async def resolve(host: str) -> list[str]:
        return ["93.184.216.34"]

    autofill.set_test_hooks(httpx.MockTransport(site), resolve)
    yield
    autofill.set_test_hooks(None, None)
    instagram.set_transport(None)
    provider.set_llm(None)


async def setup(client: AsyncClient, acct: Account, graph: Graph, rivals: str = "") -> None:
    """Our brand, a connected Instagram account and (optionally) the owner's rivals."""
    res = await client.put(
        f"{API}/brands/{acct.brand_id}",
        json={"name": "Loopy Knots", "description": CROCHET, "industry": "Crochet toys"},
        headers=acct.headers,
    )
    assert res.status_code == 200, res.text
    instagram.set_transport(httpx.MockTransport(graph))
    ws = uuid.UUID(acct.workspace_id)
    async with get_sessionmaker()() as s:
        s.add(
            SocialAccount(
                workspace_id=ws,
                platform="instagram",
                external_id="1784",
                username="loopy.knots",
                token_enc=crypto.encrypt(TOKEN),
            )
        )
        if rivals:
            ob = await s.scalar(
                select(OnboardingSession).where(OnboardingSession.workspace_id == ws)
            )
            assert ob is not None
            ob.answers = {**(ob.answers or {}), "rivals": rivals}
        await s.commit()


async def listing(client: AsyncClient, acct: Account, headers: Any = None) -> dict[str, Any]:
    res = await client.get(
        f"{API}/brands/{acct.brand_id}/competitors", headers=headers or acct.headers
    )
    assert res.status_code == 200, res.text
    data: dict[str, Any] = res.json()
    return data


async def discover(client: AsyncClient, acct: Account, fakes: FakePool, body: Any = None) -> str:
    res = await client.post(
        f"{API}/brands/{acct.brand_id}/competitors/discover",
        json=body or {},
        headers=acct.headers,
    )
    assert res.status_code == 202, res.text
    fn, args, _ = fakes.calls[-1]
    assert fn == "run_workflow_job"
    return await run_workflow(uuid.UUID(args[0]))


def by_name(items: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {i["username"] or i["website"]: i for i in items}


async def test_discovery_finds_checks_and_labels_the_closest_competitors(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    graph = Graph()
    await setup(client, alice, graph, rivals="@knotty.tales")
    async with get_sessionmaker()() as s:
        s.add(
            Competitor(
                workspace_id=uuid.UUID(alice.workspace_id),
                brand_id=uuid.UUID(alice.brand_id),
                key="dismissed.one",
                username="dismissed.one",
                status="dismissed",
            )
        )
        await s.commit()
    llm = FindLLM()
    provider.set_llm(llm)

    assert await discover(client, alice, fakes) == "completed"
    data = await listing(client, alice)
    found = by_name(data["items"])

    # The owner's name, the big brand's *India* account, and the shop we mention.
    assert set(found) == {"knotty.tales", "amigurumi.world.india", "yarnfriends"}
    assert data["market"] == "India"  # from the workspace timezone (Asia/Kolkata)

    named = found["knotty.tales"]
    assert named["status"] == "tracked" and named["source"] == "owner"  # followed straight away
    assert named["label"] == "direct_rival" and "You named them" in named["reasons"]
    assert "About your size (3,000 followers)" in named["reasons"]
    assert named["engagement_rate"] == pytest.approx(130 / 3000, abs=1e-4)

    leader = found["amigurumi.world.india"]
    assert leader["label"] == "leader" and leader["status"] == "suggested"
    assert leader["source"] == "search"
    assert "20× your followers" in leader["reasons"]  # noqa: RUF001
    assert "Also sells crochet amigurumi toys" in leader["reasons"]
    assert "Also in India" in leader["reasons"]
    assert found["yarnfriends"]["source"] == "own_mentions"

    # Every account was checked with Meta; the unreadable, the inactive, the unrelated, the
    # fan page, our own account and the dismissed one never reach the list.
    assert {"ghost.brand", "old.yarn", "sleepy.cars", "amigurumiworld.fans"} <= set(graph.asked)
    assert "dismissed.one" not in graph.asked
    assert graph.auth == {f"Bearer {TOKEN}"}

    [call] = llm.calls
    assert call["web_search"] is True and call["system"] == agent.FIND_SYSTEM
    assert "Market: India" in call["user"] and "knotty.tales" in call["user"]
    assert TOKEN not in str(llm.calls)

    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, uuid.UUID(data["run"]["id"]))
        assert run is not None and run.intent == "competitor_discovery"
        steps = (await s.scalars(select(WorkflowStep).where(WorkflowStep.run_id == run.id))).all()
    assert [st.node for st in steps] == [
        "load_profile",
        "find_candidates",
        "read_websites",
        "verify_accounts",
        "pick_official",
        "score_and_save",
    ]
    assert all(st.status == "completed" for st in steps)
    assert "with Google Search" in steps[1].output_summary


async def test_a_new_run_refreshes_suggestions_and_keeps_followed_ones(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    await setup(client, alice, Graph())
    provider.set_llm(FindLLM())
    assert await discover(client, alice, fakes) == "completed"
    items = by_name((await listing(client, alice))["items"])
    url = f"{API}/brands/{alice.brand_id}/competitors"
    res = await client.patch(
        f"{url}/{items['amigurumi.world.india']['id']}",
        json={"status": "tracked"},
        headers=alice.headers,
    )
    assert res.status_code == 200 and res.json()["status"] == "tracked"
    res = await client.patch(
        f"{url}/{items['yarnfriends']['id']}", json={"status": "dismissed"}, headers=alice.headers
    )
    assert res.status_code == 200

    # Next time the model only knows the big brand: the followed one stays, the dismissed
    # one isn't suggested again even though we still mention it.
    provider.set_llm(FindLLM({"competitors": FOUND["competitors"][:1]}))
    assert await discover(client, alice, fakes, {"market": "India"}) == "completed"
    after = by_name((await listing(client, alice))["items"])
    assert set(after) == {"amigurumi.world.india"}
    assert after["amigurumi.world.india"]["status"] == "tracked"


async def test_a_category_leader_is_kept_even_when_its_posts_look_less_close(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    # A big brand posts about more than this niche, so its captions can look unrelated
    # (here: cars). When the model names it as one of the category's best-known brands,
    # it stays on the list; the same account without the flag is dropped (test above).
    found = {
        "competitors": [
            {**c, "leader": c["name"] in ("Amigurumi World", "Sleepy Cars")}
            for c in FOUND["competitors"]
        ]
    }
    await setup(client, alice, Graph())
    provider.set_llm(FindLLM(found))
    assert await discover(client, alice, fakes) == "completed"
    items = by_name((await listing(client, alice))["items"])
    assert {"sleepy.cars", "amigurumi.world.india"} <= set(items)
    assert items["sleepy.cars"]["source"] == "search"
    assert "old.yarn" not in items  # leaders still have to be active


async def test_anywhere_searches_the_whole_world(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    await setup(client, alice, Graph())
    llm = FindLLM()
    provider.set_llm(llm)

    assert await discover(client, alice, fakes, {"market": "anywhere"}) == "completed"
    data = await listing(client, alice)
    assert data["market"] == "Anywhere"  # kept for the next search
    assert "Market: the whole world" in llm.calls[-1]["user"]
    assert "Market: India" not in llm.calls[-1]["user"]
    # No country to prefer: the brand's main (global) account, not its India one.
    found = by_name(data["items"])
    assert "amigurumi.world" in found and "amigurumi.world.india" not in found
    assert not any(r.startswith("Also in") for c in data["items"] for r in c["reasons"])
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, uuid.UUID(data["run"]["id"]))
        assert run is not None and run.title == "Finding competitors worldwide"

    # An empty box means the whole world too; no market given keeps the last choice.
    for body in ({"market": ""}, {"market": " Worldwide "}, {}):
        await discover(client, alice, fakes, body)
        assert (await listing(client, alice))["market"] == "Anywhere"
    await discover(client, alice, fakes, {"market": "Sri Lanka"})
    assert (await listing(client, alice))["market"] == "Sri Lanka"


def test_what_counts_as_anywhere() -> None:
    assert scoring.chosen_market(None) is None  # nothing given: the default (timezone)
    for raw in ("", "  ", "Anywhere", "WORLDWIDE", "global", "whole  world", "everywhere."):
        assert scoring.chosen_market(raw) == scoring.WORLDWIDE
    assert scoring.chosen_market("  United   States ") == "United States"


async def test_without_web_search_it_falls_back_to_the_model(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    await setup(client, alice, Graph())
    llm = FindLLM(no_search=True)
    provider.set_llm(llm)
    assert await discover(client, alice, fakes) == "completed"
    assert [c["web_search"] for c in llm.calls] == [True, False]
    items = by_name((await listing(client, alice))["items"])
    assert items["amigurumi.world.india"]["source"] == "model"


async def test_an_expired_instagram_login_fails_the_run_with_a_clear_message(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    await setup(client, alice, Graph(expired=True))
    provider.set_llm(FindLLM())
    assert await discover(client, alice, fakes) == "failed"
    run = (await listing(client, alice))["run"]
    assert "Reconnect Instagram" in run["error"]


async def test_a_missing_meta_permission_fails_the_run_instead_of_finding_nobody(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    await setup(client, alice, Graph(no_permission=True))
    provider.set_llm(FindLLM())
    assert await discover(client, alice, fakes) == "failed"
    run = (await listing(client, alice))["run"]
    assert "pages_read_engagement" in run["error"]

    res = await client.post(
        f"{API}/brands/{alice.brand_id}/competitors",
        json={"username": "knotty.tales"},
        headers=alice.headers,
    )
    assert res.status_code == 502
    assert "pages_read_engagement" in res.json()["error"]["message"]


async def test_discovery_needs_instagram(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    provider.set_llm(FindLLM())
    assert (await listing(client, alice))["instagram_connected"] is False
    assert await discover(client, alice, fakes) == "failed"
    assert "Connect Instagram" in (await listing(client, alice))["run"]["error"]


async def test_add_by_username_or_website(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    url = f"{API}/brands/{alice.brand_id}/competitors"
    res = await client.post(url, json={"username": "knotty.tales"}, headers=alice.headers)
    assert res.status_code == 409 and "Connect Instagram" in res.json()["error"]["message"]

    await setup(client, alice, Graph())
    res = await client.post(
        url, json={"username": "https://www.instagram.com/Knotty.Tales/"}, headers=alice.headers
    )
    assert res.status_code == 201, res.text
    c = res.json()
    assert c["username"] == "knotty.tales" and c["status"] == "tracked"
    assert c["followers"] == 3000 and c["label"] == "direct_rival"

    res = await client.post(url, json={"username": "ghost.brand"}, headers=alice.headers)
    assert res.status_code == 422 and "Business and Creator" in res.json()["error"]["message"]
    res = await client.post(url, json={"username": "@loopy.knots"}, headers=alice.headers)
    assert res.status_code == 422 and "your own account" in res.json()["error"]["message"]
    res = await client.post(url, json={}, headers=alice.headers)
    assert res.status_code == 422

    # A website that links its Instagram account: the account is checked and followed.
    res = await client.post(url, json={"website": "amigurumiworld.example"}, headers=alice.headers)
    assert res.status_code == 201, res.text
    assert res.json()["username"] == "amigurumi.world"
    # A website without one: followed as a website.
    res = await client.post(url, json={"website": "nosocial.example"}, headers=alice.headers)
    assert res.status_code == 201, res.text
    site_only = res.json()
    assert site_only["username"] is None and site_only["website"] == "https://nosocial.example"

    # Adding the same account again doesn't make a second row.
    res = await client.post(url, json={"username": "knotty.tales"}, headers=alice.headers)
    assert res.status_code == 201
    assert len((await listing(client, alice))["items"]) == 3


async def test_a_dismissed_one_is_listed_apart_and_can_be_undone(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    ws, brand = uuid.UUID(alice.workspace_id), uuid.UUID(alice.brand_id)
    async with get_sessionmaker()() as s:
        for name in ("adidas", "nike"):
            s.add(
                Competitor(
                    workspace_id=ws, brand_id=brand, key=name, username=name, name=name, score=60
                )
            )
        await s.commit()
    data = await listing(client, alice)
    assert data["dismissed"] == []
    ids = {c["username"]: c["id"] for c in data["items"]}
    url = f"{API}/brands/{alice.brand_id}/competitors/{ids['adidas']}"

    res = await client.patch(url, json={"status": "dismissed"}, headers=alice.headers)
    assert res.status_code == 200
    data = await listing(client, alice)
    assert [c["username"] for c in data["items"]] == ["nike"]
    assert [c["username"] for c in data["dismissed"]] == ["adidas"]

    # Undo: back to the suggestions.
    res = await client.patch(url, json={"status": "suggested"}, headers=alice.headers)
    assert res.status_code == 200
    data = await listing(client, alice)
    assert {c["username"] for c in data["items"]} == {"adidas", "nike"}
    assert data["dismissed"] == []


async def test_at_most_five_followed(client: AsyncClient, alice: Account, fakes: FakePool) -> None:
    ws, brand = uuid.UUID(alice.workspace_id), uuid.UUID(alice.brand_id)
    async with get_sessionmaker()() as s:
        for i in range(6):
            s.add(
                Competitor(
                    workspace_id=ws,
                    brand_id=brand,
                    key=f"rival{i}",
                    username=f"rival{i}",
                    status="tracked" if i < 5 else "suggested",
                )
            )
        await s.commit()
    listed = (await listing(client, alice))["items"]
    assert [i["status"] for i in listed] == ["tracked"] * 5 + ["suggested"]  # followed first
    items = by_name(listed)
    url = f"{API}/brands/{alice.brand_id}/competitors/{items['rival5']['id']}"
    res = await client.patch(url, json={"status": "tracked"}, headers=alice.headers)
    assert res.status_code == 409 and "5 competitors" in res.json()["error"]["message"]
    gone = f"{API}/brands/{alice.brand_id}/competitors/{items['rival0']['id']}"
    assert (await client.delete(gone, headers=alice.headers)).status_code == 204
    res = await client.patch(url, json={"status": "tracked"}, headers=alice.headers)
    assert res.status_code == 200


async def test_roles_and_tenancy(
    client: AsyncClient, alice: Account, bob: Account, fakes: FakePool
) -> None:
    url = f"{API}/brands/{alice.brand_id}/competitors"
    # Another workspace's brand: not found.
    assert (await client.get(url, headers=bob.headers)).status_code == 404
    await add_member(alice, bob, Role.editor)
    editor = as_member(bob, alice)
    assert (await client.get(url, headers=editor)).status_code == 200  # editors can look
    res = await client.post(f"{url}/discover", json={}, headers=editor)
    assert res.status_code == 403
    res = await client.post(url, json={"username": "knotty.tales"}, headers=editor)
    assert res.status_code == 403


async def test_reviewers_dont_see_competitors(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.reviewer)
    url = f"{API}/brands/{alice.brand_id}/competitors"
    assert (await client.get(url, headers=as_member(bob, alice))).status_code == 403


async def test_finishing_onboarding_starts_discovery_only_with_instagram(
    client: AsyncClient, alice: Account, fakes: FakePool, web: Any
) -> None:
    ws = uuid.UUID(alice.workspace_id)

    async def finish() -> list[str]:
        async with get_sessionmaker()() as s:
            run = WorkflowRun(
                workspace_id=ws,
                brand_id=uuid.UUID(alice.brand_id),
                intent="onboarding",
                title="Onboarding",
                request={},
                trace_id="t",
            )
            s.add(run)
            await s.commit()
            ob = await s.scalar(
                select(OnboardingSession).where(OnboardingSession.workspace_id == ws)
            )
            assert ob is not None
            ob.run_id, ob.status = run.id, "samples"
            await s.commit()
            run_id = run.id
        await onboarding.finished(run_id)
        return [a[0] for fn, a, _ in fakes.calls if fn == "run_workflow_job"]

    assert await finish() == []  # no Instagram: nothing to check accounts with
    await setup(client, alice, Graph())
    [run_id] = await finish()
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, uuid.UUID(run_id))
        assert run is not None and run.intent == "competitor_discovery"
        assert run.request == {"market": "India"}


# ---------------- the rules on their own ----------------
def test_names_the_owner_typed() -> None:
    assert parse_names("@Puma, nike.com\nhttps://reebok.com  instagram.com/asics/ crafty.k") == [
        {"username": "puma"},
        {"website": "nike.com"},
        {"website": "https://reebok.com"},
        {"username": "asics"},
        {"username": "crafty.k"},
    ]
    assert mentions(["Thanks @Yarn.Shop and @yarn.shop.", "with @other"]) == ["yarn.shop", "other"]


def test_official_account_and_region() -> None:
    accs = [
        {**scoring_account("puma", 10_000_000, "https://puma.com")},
        {**scoring_account("pumaindia", 500_000, "https://in.puma.com", bio="Puma India")},
        {**scoring_account("puma_shoes_store", 20_000, "https://cheap-shoes.example")},
    ]
    group = {"website": "https://puma.com", "usernames": [], "site_usernames": []}

    def pick(g: dict[str, Any], pool: list[dict[str, Any]], market: str) -> str:
        best = agent._official(g, pool, market)
        assert best is not None
        return str(best["username"])

    assert pick(group, accs, "India") == "pumaindia"
    assert pick(group, accs, "Germany") == "puma"
    # No website to go by: a fan page loses to the brand itself.
    fans = [scoring_account("puma.fanpage", 900_000, "", bio="Fan page"), accs[0]]
    assert pick({"usernames": []}, fans, "") == "puma"


def test_labels_and_scores() -> None:
    near = scoring.stats({"followers": 3000, "posts": [{"likes": 100, "comments": 20}]})
    assert scoring.label_for(3000, 2000) == "direct_rival"
    assert scoring.label_for(9000, 2000) == "leader"
    assert scoring.label_for(150_000, None) == "leader"  # our size unknown
    close = scoring.score(closeness=1.0, market=True, s=near, ours=2000)
    far = scoring.score(closeness=0.2, market=False, s=near, ours=2000)
    assert 0 <= far < close <= 100
    # Follower counts read like Instagram's: cut down, never rounded up.
    assert [
        scoring.compact(n)
        for n in (3000, 9_999, 17_266, 42_091, 629_483, 1_560_359, 29_763_910, 150_000_000)
    ] == ["3,000", "9,999", "17.2K", "42K", "629K", "1.5M", "29.7M", "150M"]
    assert scoring.market_for_timezone("Asia/Kolkata") == "India"
    assert scoring.market_for_timezone("America/Chicago") == "United States"
    assert scoring.in_market({"website": "https://shop.example.in"}, "India")


def scoring_account(username: str, followers: int, website: str, bio: str = "") -> dict[str, Any]:
    return {
        "username": username,
        "name": username,
        "biography": bio,
        "website": website,
        "followers": followers,
        "posts": [],
    }


async def test_a_competitors_profile_picture_is_kept_in_our_storage(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Instagram's picture links expire after a few days: the page shows our copy."""
    from io import BytesIO

    from PIL import Image

    from app.core.storage import get_store
    from app.modules.competitors.pictures import keep_pictures

    png = BytesIO()
    Image.new("RGB", (320, 320), "red").save(png, "PNG")

    async def fake_get(url: str, **_: Any) -> tuple[bytes, str, str]:
        assert url == "https://cdn.example/rival.one.png"
        return png.getvalue(), "image/png", url

    monkeypatch.setattr(autofill, "safe_get", fake_get)
    brand = uuid.UUID(alice.brand_id)
    async with get_sessionmaker()() as s:
        s.add(
            Competitor(
                workspace_id=uuid.UUID(alice.workspace_id),
                brand_id=brand,
                key="rival.one",
                username="rival.one",
                picture_url="https://cdn.example/old.png",
                status="tracked",
            )
        )
        await s.commit()
    assert await keep_pictures(brand, {"rival.one": "https://cdn.example/rival.one.png"}) == 1

    item = (await listing(client, alice))["items"][0]
    link = item["picture_url"]
    assert link.startswith(f"{API}/media/competitor-pictures/{brand}/rival.one?") and "sig=" in link
    res = await client.get(link)
    assert res.status_code == 200 and res.headers["content-type"] == "image/jpeg"
    assert max(Image.open(BytesIO(res.content)).size) == 160  # made small
    # A tampered link is refused.
    assert (await client.get(link.replace("rival.one", "rival.two"))).status_code == 403

    # Removing the competitor removes our copy too.
    res = await client.delete(
        f"{API}/brands/{alice.brand_id}/competitors/{item['id']}", headers=alice.headers
    )
    assert res.status_code == 204
    assert f"competitor-pictures/{brand}/rival.one.jpg" not in get_store().objects  # type: ignore[attr-defined]
