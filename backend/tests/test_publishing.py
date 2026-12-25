"""Phase 6: campaigns, the full status machine, calendar, publisher and notifications."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.ai.agents.runner import run_workflow
from app.ai.llm import provider
from app.core.db import get_sessionmaker
from app.modules.content.models import ContentAsset, ContentStatusHistory
from app.modules.content.schemas import DraftPayload
from app.modules.publishing.publisher import (
    HandoffPublisher,
    PublishError,
    PublishResult,
    set_publisher,
)
from app.modules.publishing.service import publish_due
from app.modules.workspaces.models import Role
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member
from tests.test_content import GOOD, GOOD_ANY, SeqLLM, generate
from tests.test_workflows import STRATEGY

API = "/api/v1"


def iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat()


NOW = datetime.now(UTC)


def campaign_body(acct: Account, **over: Any) -> dict[str, Any]:
    return {
        "brand_id": acct.brand_id,
        "name": "Monsoon launch",
        "objective": "Brand awareness",
        "audience_message": "Candle lovers who want cosy rainy evenings at home.",
        "start_date": iso(NOW - timedelta(days=1)),
        "end_date": iso(NOW + timedelta(days=30)),
        "channels": ["instagram"],
        **over,
    }


async def approved_post(client: AsyncClient, acct: Account) -> dict[str, Any]:
    item = await generate(client, acct, SeqLLM(GOOD))
    url = f"{API}/content/{item['id']}"
    await client.post(f"{url}/submit", headers=acct.headers)
    res = await client.post(f"{url}/approve", headers=acct.headers)
    assert res.json()["status"] == "approved"
    return dict(res.json())


async def slot(client: AsyncClient, acct: Account, cid: str, when: datetime) -> Any:
    return await client.patch(
        f"{API}/calendar/{cid}", json={"scheduled_at": iso(when)}, headers=acct.headers
    )


async def make_due(cid: str) -> None:
    async with get_sessionmaker()() as s:
        a = await s.get(ContentAsset, uuid.UUID(cid))
        assert a is not None
        a.scheduled_at = datetime.now(UTC) - timedelta(seconds=1)
        await s.commit()


class Counting:
    name = "counting"

    def __init__(self, fail: str | None = None) -> None:
        self.calls = 0
        self.fail = fail

    async def publish(self, item: ContentAsset, *, idempotency_key: str) -> PublishResult:
        self.calls += 1
        if self.fail:
            raise PublishError(self.fail)
        return PublishResult(external_id=f"ext-{idempotency_key[:8]}", url="https://example.test/p")


@pytest.fixture(autouse=True)
def _publisher() -> Any:
    yield
    set_publisher(None)


# ---------- status machine ----------
async def test_schedule_publish_and_history(client: AsyncClient, alice: Account) -> None:
    post = await approved_post(client, alice)
    url = f"{API}/content/{post['id']}"
    # No slot yet -> 409; past slot -> 422 from the calendar.
    res = await client.post(f"{url}/schedule", headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "no_slot"
    res = await slot(client, alice, post["id"], NOW - timedelta(hours=1))
    assert res.status_code == 422 and res.json()["error"]["code"] == "in_past"

    when = NOW + timedelta(days=2)
    assert (await slot(client, alice, post["id"], when)).status_code == 200
    scheduled = (await client.post(f"{url}/schedule", headers=alice.headers)).json()
    assert scheduled["status"] == "scheduled"

    # Not due yet: the publisher leaves it alone.
    assert await publish_due() == {"published": 0, "failed": 0}
    await make_due(post["id"])
    assert await publish_due() == {"published": 1, "failed": 0}
    done = (await client.get(url, headers=alice.headers)).json()
    assert done["status"] == "published"
    assert done["published_url"].startswith("https://simulated.creatorflow.local/instagram/sim_")

    async with get_sessionmaker()() as s:
        steps = (
            await s.scalars(
                select(ContentStatusHistory)
                .where(ContentStatusHistory.content_id == uuid.UUID(post["id"]))
                .order_by(ContentStatusHistory.created_at)
            )
        ).all()
    assert [(h.from_status, h.to_status, h.source) for h in steps] == [
        (None, "draft", "agent"),
        ("draft", "in_review", "user"),
        ("in_review", "approved", "user"),
        ("approved", "scheduled", "user"),
        ("scheduled", "published", "publisher"),
    ]
    # Published posts are history.
    assert (await client.patch(url, json={"title": "x"}, headers=alice.headers)).status_code == 409
    assert (await slot(client, alice, post["id"], when)).status_code == 409


async def test_illegal_transitions_are_409(client: AsyncClient, alice: Account) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    url = f"{API}/content/{item['id']}"
    for action in ("schedule", "unschedule", "retry", "approve"):
        res = await client.post(f"{url}/{action}", headers=alice.headers)
        assert res.status_code == 409, action
        assert res.json()["error"]["code"] == "invalid_transition"


async def test_unschedule_and_edit_after_scheduling(client: AsyncClient, alice: Account) -> None:
    post = await approved_post(client, alice)
    url = f"{API}/content/{post['id']}"
    await slot(client, alice, post["id"], NOW + timedelta(days=1))
    await client.post(f"{url}/schedule", headers=alice.headers)
    back = (await client.post(f"{url}/unschedule", headers=alice.headers)).json()
    assert back["status"] == "approved" and back["scheduled_at"] is not None
    await client.post(f"{url}/schedule", headers=alice.headers)
    payload = {**post["current"], "hook": "Changed after scheduling."}
    edited = (await client.patch(url, json={"payload": payload}, headers=alice.headers)).json()
    assert edited["status"] == "in_review"  # needs a fresh review before it can go out


async def test_failed_publish_notifies_and_retry_succeeds(
    client: AsyncClient, alice: Account
) -> None:
    post = await approved_post(client, alice)
    url = f"{API}/content/{post['id']}"
    await slot(client, alice, post["id"], NOW + timedelta(days=1))
    await client.post(f"{url}/schedule", headers=alice.headers)
    await make_due(post["id"])
    set_publisher(Counting(fail="Instagram rejected the caption"))
    assert await publish_due() == {"published": 0, "failed": 1}
    failed = (await client.get(url, headers=alice.headers)).json()
    assert failed["status"] == "failed"

    notes = (await client.get(f"{API}/notifications", headers=alice.headers)).json()
    assert notes["unread"] == 1
    [n] = notes["items"]
    assert n["kind"] == "publish_failed" and "Instagram rejected" in n["message"]

    pub = Counting()
    set_publisher(pub)
    retried = (await client.post(f"{url}/retry", headers=alice.headers)).json()
    assert retried["status"] == "scheduled"
    await make_due(post["id"])
    assert await publish_due() == {"published": 1, "failed": 0}
    assert pub.calls == 1
    assert (
        await client.post(f"{API}/notifications/read", headers=alice.headers)
    ).status_code == 204
    assert (await client.get(f"{API}/notifications", headers=alice.headers)).json()["unread"] == 0


async def test_a_retry_never_posts_twice(client: AsyncClient, alice: Account) -> None:
    """If the platform accepted the post but we crashed before saving 'published', the
    saved external id stops the next tick from posting it again."""
    post = await approved_post(client, alice)
    url = f"{API}/content/{post['id']}"
    await slot(client, alice, post["id"], NOW + timedelta(days=1))
    await client.post(f"{url}/schedule", headers=alice.headers)
    async with get_sessionmaker()() as s:
        a = await s.get(ContentAsset, uuid.UUID(post["id"]))
        assert a is not None
        a.external_id, a.published_url = "ext-already", "https://example.test/already"
        a.scheduled_at = datetime.now(UTC) - timedelta(seconds=1)
        await s.commit()
    pub = Counting()
    set_publisher(pub)
    assert await publish_due() == {"published": 1, "failed": 0}
    assert pub.calls == 0
    done = (await client.get(url, headers=alice.headers)).json()
    assert done["status"] == "published" and done["published_url"] == "https://example.test/already"


class CrashesOnSecond(Counting):
    async def publish(self, item: ContentAsset, *, idempotency_key: str) -> PublishResult:
        if self.calls == 1:
            raise SystemExit("worker killed")  # not an error the tick handles
        return await super().publish(item, idempotency_key=idempotency_key)


async def test_a_crash_mid_batch_keeps_the_posts_already_out(
    client: AsyncClient, alice: Account
) -> None:
    """Each post is saved as soon as it's out: a crash on the next one can't undo that,
    so the first is never posted twice."""
    ids = []
    for _ in range(2):
        post = await approved_post(client, alice)
        await slot(client, alice, post["id"], NOW + timedelta(days=1))
        await client.post(f"{API}/content/{post['id']}/schedule", headers=alice.headers)
        await make_due(post["id"])
        ids.append(post["id"])
    pub = CrashesOnSecond()
    set_publisher(pub)
    with pytest.raises(SystemExit):
        await publish_due()
    statuses = [
        (await client.get(f"{API}/content/{i}", headers=alice.headers)).json()["status"]
        for i in ids
    ]
    assert sorted(statuses) == ["published", "scheduled"]
    again = Counting()
    set_publisher(again)
    assert await publish_due() == {"published": 1, "failed": 0}
    assert again.calls == 1  # only the one that hadn't gone out


async def test_publisher_checklist_blocks_invalid_posts(
    client: AsyncClient, alice: Account
) -> None:
    post = await approved_post(client, alice)
    url = f"{API}/content/{post['id']}"
    await slot(client, alice, post["id"], NOW + timedelta(days=1))
    await client.post(f"{url}/schedule", headers=alice.headers)
    async with get_sessionmaker()() as s:
        a = await s.get(ContentAsset, uuid.UUID(post["id"]))
        assert a is not None
        a.validation = {"errors": [{"code": "x", "message": "bad"}], "warnings": []}
        a.scheduled_at = datetime.now(UTC) - timedelta(seconds=1)
        await s.commit()
    assert await publish_due() == {"published": 0, "failed": 1}
    assert (await client.get(url, headers=alice.headers)).json()["status"] == "failed"


# ---------- calendar ----------
async def test_calendar_lists_plans_and_respects_campaign_dates(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    camp = (
        await client.post(
            f"{API}/campaigns",
            json=campaign_body(alice, generate=False, end_date=iso(NOW + timedelta(days=5))),
            headers=alice.headers,
        )
    ).json()
    body = {
        "brand_id": alice.brand_id,
        "title": "Rainy-day reel",
        "platform": "instagram",
        "format": "social_caption",
        "campaign_id": camp["id"],
    }
    res = await client.post(
        f"{API}/calendar",
        json={**body, "scheduled_at": iso(NOW + timedelta(days=9))},
        headers=alice.headers,
    )
    assert res.status_code == 422 and res.json()["error"]["code"] == "outside_campaign"
    planned = (
        await client.post(
            f"{API}/calendar",
            json={**body, "scheduled_at": iso(NOW + timedelta(days=2))},
            headers=alice.headers,
        )
    ).json()
    assert planned["status"] == "draft" and planned["campaign_id"] == camp["id"]

    q = f"from={iso(NOW)}&to={iso(NOW + timedelta(days=7))}".replace("+", "%2B")
    items = (await client.get(f"{API}/calendar?{q}", headers=alice.headers)).json()["items"]
    assert [i["id"] for i in items] == [planned["id"]]
    other = await client.get(f"{API}/calendar?{q}&platform=linkedin", headers=alice.headers)
    assert other.status_code == 422  # Instagram only
    assert (await client.get(f"{API}/calendar?{q}", headers=bob.headers)).json()["items"] == []
    # Drag outside the campaign -> 422; another workspace -> 404.
    res = await slot(client, alice, planned["id"], NOW + timedelta(days=8))
    assert res.status_code == 422
    assert (await slot(client, bob, planned["id"], NOW + timedelta(days=3))).status_code == 404


# ---------- campaigns ----------
async def test_campaign_crud_and_roles(client: AsyncClient, alice: Account, bob: Account) -> None:
    res = await client.post(
        f"{API}/campaigns", json=campaign_body(alice, generate=False), headers=alice.headers
    )
    assert res.status_code == 201
    c = res.json()
    assert (c["status"], c["planned_count"], c["approved_count"], c["run_id"]) == (
        "planning",
        0,
        0,
        None,
    )
    upd = await client.patch(
        f"{API}/campaigns/{c['id']}", json={"status": "active"}, headers=alice.headers
    )
    assert upd.json()["status"] == "active"
    bad = campaign_body(alice, end_date=iso(NOW - timedelta(days=5)))
    assert (
        await client.post(f"{API}/campaigns", json=bad, headers=alice.headers)
    ).status_code == 422
    assert (
        await client.post(
            f"{API}/campaigns", json={**bad, "objective": "Vibes"}, headers=alice.headers
        )
    ).status_code == 422

    assert (await client.get(f"{API}/campaigns/{c['id']}", headers=bob.headers)).status_code == 404
    await add_member(alice, bob, Role.reviewer)
    h = as_member(bob, alice)
    assert (await client.get(f"{API}/campaigns", headers=h)).json()["items"][0]["id"] == c["id"]
    res = await client.post(f"{API}/campaigns", json=campaign_body(alice), headers=h)
    assert res.status_code == 403


async def test_exit_checklist_campaign_to_published(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    """Campaign from a brief -> 5 drafts -> sent and approved as one campaign ->
    3 on the calendar -> published."""
    c = (
        await client.post(f"{API}/campaigns", json=campaign_body(alice), headers=alice.headers)
    ).json()
    assert c["run_id"] and c["planned_count"] == 5 and c["run_status"] == "queued"
    _, args, _ = fakes.calls[-1]
    assert args == (c["run_id"],)

    five = {**STRATEGY, "posts": STRATEGY["posts"] * 3}
    slides = [
        {"heading": f"Tip {i}", "text": "Trim the wick.", "visual_note": "x"} for i in range(5)
    ]
    # One reply fits every format: captions drop the slides, carousels keep them.
    provider.set_llm(SeqLLM(five, {**GOOD, "slides": slides}))
    assert await run_workflow(uuid.UUID(c["run_id"])) == "awaiting_approval"
    c = (await client.get(f"{API}/campaigns/{c['id']}", headers=alice.headers)).json()
    assert c["strategy"]["theme"] == "Monsoon evenings at home"
    assert sum(c["strategy"]["content_mix"].values()) == 5
    assert (c["status"], c["draft_count"], c["review_state"]) == ("planning", 5, "not_sent")

    drafts = (
        await client.get(f"{API}/content?campaign_id={c['id']}", headers=alice.headers)
    ).json()["items"]
    assert len(drafts) == 5
    sent = await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    assert sent.status_code == 200
    assert (sent.json()["status"], sent.json()["in_review_count"]) == ("needs_review", 5)
    assert sent.json()["review_state"] == "in_review"
    c = (await client.post(f"{API}/campaigns/{c['id']}/approve", headers=alice.headers)).json()
    assert (c["approved_count"], c["planned_count"], c["review_state"]) == (5, 5, "approved")

    for i, d in enumerate(drafts[:3]):
        assert (await slot(client, alice, d["id"], NOW + timedelta(days=i + 1))).status_code == 200
        res = await client.post(f"{API}/content/{d['id']}/schedule", headers=alice.headers)
        assert res.json()["status"] == "scheduled"
    cal = (await client.get(f"{API}/calendar?campaign_id={c['id']}", headers=alice.headers)).json()[
        "items"
    ]
    assert {i["id"] for i in cal} == {d["id"] for d in drafts[:3]}

    for d in drafts[:3]:
        await make_due(d["id"])
    assert await publish_due() == {"published": 3, "failed": 0}
    statuses = sorted(
        i["status"]
        for i in (
            await client.get(f"{API}/content?campaign_id={c['id']}", headers=alice.headers)
        ).json()["items"]
    )
    assert statuses == ["approved", "approved", "published", "published", "published"]


async def test_accepting_the_agents_schedule(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    c = (
        await client.post(
            f"{API}/campaigns", json=campaign_body(alice, posts=2), headers=alice.headers
        )
    ).json()
    provider.set_llm(SeqLLM(STRATEGY, GOOD_ANY))
    await run_workflow(uuid.UUID(c["run_id"]))
    await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    await client.post(f"{API}/campaigns/{c['id']}/approve", headers=alice.headers)
    resume = fakes.calls[-1][2]["resume"]
    assert await run_workflow(uuid.UUID(c["run_id"]), resume=resume) == "completed"

    run = (await client.get(f"{API}/workflows/runs/{c['run_id']}", headers=alice.headers)).json()
    assert len(run["schedule_proposal"]) == 2
    res = await client.post(f"{API}/workflows/runs/{c['run_id']}/schedule", headers=alice.headers)
    assert res.status_code == 200
    assert [d["status"] for d in res.json()["drafts"]] == ["scheduled", "scheduled"]
    again = await client.post(f"{API}/workflows/runs/{c['run_id']}/schedule", headers=alice.headers)
    assert again.status_code == 409  # already scheduled


async def test_submit_notifies_reviewers(client: AsyncClient, alice: Account, bob: Account) -> None:
    await add_member(alice, bob, Role.reviewer)
    item = await generate(client, alice, SeqLLM(GOOD))
    await client.post(f"{API}/content/{item['id']}/submit", headers=alice.headers)
    mine = (await client.get(f"{API}/notifications", headers=alice.headers)).json()
    assert mine["items"] == []  # the author isn't notified of their own submission
    theirs = (await client.get(f"{API}/notifications", headers=as_member(bob, alice))).json()
    [n] = theirs["items"]
    assert n["kind"] == "review_needed" and n["link"] == "/approvals" and not n["read"]
    # Notifications stay inside their workspace.
    assert (await client.get(f"{API}/notifications", headers=bob.headers)).json()["items"] == []


def test_draft_payload_defaults() -> None:
    assert DraftPayload().hook == ""


# ---------- hand-off (post from the phone) ----------
async def test_handoff_reminds_once_and_keeps_the_post_scheduled(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    set_publisher(HandoffPublisher())
    post = await approved_post(client, alice)
    # Written by an editor: only the owner (who posts) is reminded.
    await add_member(alice, bob, Role.editor)
    async with get_sessionmaker()() as s:
        a = await s.get(ContentAsset, uuid.UUID(post["id"]))
        assert a is not None
        a.created_by = uuid.UUID(bob.user_id)
        await s.commit()
    url = f"{API}/content/{post['id']}"
    await slot(client, alice, post["id"], NOW + timedelta(days=1))
    await client.post(f"{url}/schedule", headers=alice.headers)
    assert await publish_due() == {"published": 0, "failed": 0, "reminded": 0}  # not due yet

    await make_due(post["id"])
    assert await publish_due() == {"published": 0, "failed": 0, "reminded": 1}
    assert await publish_due() == {"published": 0, "failed": 0, "reminded": 0}  # only once
    item = (await client.get(url, headers=alice.headers)).json()
    assert item["status"] == "scheduled" and item["published_url"] is None
    [n] = (await client.get(f"{API}/notifications", headers=alice.headers)).json()["items"]
    assert n["kind"] == "post_due"
    assert "Post to Instagram" in n["message"] and n["link"].endswith(f"open={post['id']}")
    editor_bell = (await client.get(f"{API}/notifications", headers=as_member(bob, alice))).json()
    assert not [i for i in editor_bell["items"] if i["kind"] == "post_due"]

    # A new time means a new reminder.
    await slot(client, alice, post["id"], NOW + timedelta(days=2))
    await make_due(post["id"])
    assert await publish_due() == {"published": 0, "failed": 0, "reminded": 1}


async def test_mark_posted_from_phone(client: AsyncClient, alice: Account, bob: Account) -> None:
    post = await approved_post(client, alice)
    url = f"{API}/content/{post['id']}"
    bad = await client.post(
        f"{url}/posted", json={"url": "instagram.com/p/x"}, headers=alice.headers
    )
    assert bad.status_code == 422

    await add_member(alice, bob, Role.editor)
    res = await client.post(f"{url}/posted", json={}, headers=as_member(bob, alice))
    assert res.status_code == 403  # only owners post to the brand's accounts

    link = "https://www.instagram.com/p/abc123/"
    done = await client.post(f"{url}/posted", json={"url": f"  {link} "}, headers=alice.headers)
    assert done.status_code == 200
    body = done.json()
    assert body["status"] == "published" and body["published_url"] == link
    assert body["published_at"] is not None
    again = await client.post(f"{url}/posted", headers=alice.headers)
    assert again.status_code == 409 and again.json()["error"]["code"] == "invalid_transition"

    async with get_sessionmaker()() as s:
        last = (
            await s.scalars(
                select(ContentStatusHistory)
                .where(ContentStatusHistory.content_id == uuid.UUID(post["id"]))
                .order_by(ContentStatusHistory.created_at.desc())
            )
        ).first()
    assert last is not None and (last.from_status, last.to_status, last.source) == (
        "approved",
        "published",
        "handoff",
    )


async def test_drafts_cannot_be_marked_posted(client: AsyncClient, alice: Account) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    res = await client.post(f"{API}/content/{item['id']}/posted", headers=alice.headers)
    assert res.status_code == 409
