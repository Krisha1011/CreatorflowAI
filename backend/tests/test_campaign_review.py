"""Campaign review: the editor sends a whole campaign; a reviewer decides on it whole."""

import uuid
from typing import Any

from httpx import AsyncClient

from app.ai.agents.runner import run_workflow
from app.ai.llm import provider
from app.core.db import get_sessionmaker
from app.modules.workflows.models import WorkflowRun
from app.modules.workspaces.models import Role
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member
from tests.test_content import GOOD, SeqLLM
from tests.test_publishing import campaign_body
from tests.test_workflows import STRATEGY

API = "/api/v1"
# One reply fits both Instagram formats: captions drop the slides, carousels keep them.
REPLY = {
    **GOOD,
    "slides": [
        {"heading": f"Tip {i}", "text": "Trim the wick.", "visual_note": "x"} for i in range(5)
    ],
}


async def drafted_campaign(client: AsyncClient, acct: Account) -> dict[str, Any]:
    """A Campaign Manager campaign whose agents drafted 2 posts (not sent yet)."""
    c = (
        await client.post(
            f"{API}/campaigns", json=campaign_body(acct, posts=2), headers=acct.headers
        )
    ).json()
    provider.set_llm(SeqLLM(STRATEGY, REPLY))
    assert await run_workflow(uuid.UUID(c["run_id"])) == "awaiting_approval"
    return dict((await client.get(f"{API}/campaigns/{c['id']}", headers=acct.headers)).json())


async def test_a_new_campaign_drafts_its_posts_in_the_chosen_tone(
    client: AsyncClient, alice: Account
) -> None:
    body = campaign_body(alice, posts=2, tone="Storytelling")
    c = (await client.post(f"{API}/campaigns", json=body, headers=alice.headers)).json()
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, uuid.UUID(c["run_id"]))
        assert run is not None
        assert run.request["tone"] == "Storytelling" and run.request["campaign_id"] == c["id"]
        assert run.request["use_documents"] is True


async def test_a_campaign_can_skip_the_brand_documents(client: AsyncClient, alice: Account) -> None:
    """Switched off, the agents write from the brand profile only (no files read)."""
    body = {**campaign_body(alice, posts=2), "use_documents": False}
    c = (await client.post(f"{API}/campaigns", json=body, headers=alice.headers)).json()
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, uuid.UUID(c["run_id"]))
        assert run is not None and run.request["use_documents"] is False
    provider.set_llm(SeqLLM(STRATEGY, REPLY))
    assert await run_workflow(uuid.UUID(c["run_id"])) == "awaiting_approval"
    steps = (await client.get(f"{API}/workflows/runs/{c['run_id']}", headers=alice.headers)).json()[
        "steps"
    ]
    brand = next(st for st in steps if st["node"] == "brand_intelligence")
    assert brand["output_summary"].startswith("Brand documents switched off")
    # Another outline for the same campaign can choose again.
    res = await client.post(
        f"{API}/campaigns/{c['id']}/generate", json={"use_documents": False}, headers=alice.headers
    )
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, uuid.UUID(res.json()["run_id"]))
        assert run is not None and run.request["use_documents"] is False


async def posts(client: AsyncClient, acct: Account, cid: str) -> list[dict[str, Any]]:
    res = await client.get(f"{API}/content?campaign_id={cid}", headers=acct.headers)
    return list(res.json()["items"])


async def test_drafts_wait_for_the_editor_then_go_as_one_package(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.reviewer)
    c = await drafted_campaign(client, alice)
    assert (c["review_state"], c["draft_count"], c["in_review_count"]) == ("not_sent", 2, 0)
    # Reviewers aren't told anything until the editor sends the campaign.
    reviewer = as_member(bob, alice)
    assert (await client.get(f"{API}/notifications", headers=reviewer)).json()["items"] == []

    res = await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    assert res.status_code == 200
    sent = res.json()
    assert (sent["review_state"], sent["in_review_count"], sent["draft_count"]) == (
        "in_review",
        2,
        0,
    )
    assert sent["submitted_at"] is not None
    assert {p["status"] for p in await posts(client, alice, c["id"])} == {"in_review"}
    [n] = (await client.get(f"{API}/notifications", headers=reviewer)).json()["items"]
    assert n["link"] == f"/approvals/campaigns/{c['id']}"
    assert n["message"] == "Campaign “Monsoon launch” (2 posts) needs review"
    again = await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    assert again.status_code == 409 and again.json()["error"]["code"] == "nothing_to_send"


async def test_campaign_posts_are_not_reviewed_one_by_one(
    client: AsyncClient, alice: Account
) -> None:
    c = await drafted_campaign(client, alice)
    first = (await posts(client, alice, c["id"]))[0]
    url = f"{API}/content/{first['id']}"
    res = await client.post(f"{url}/submit", headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "campaign_review"
    assert "send the whole campaign" in res.json()["error"]["message"]

    await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    res = await client.post(f"{url}/approve", headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "campaign_review"


async def test_one_post_can_go_back_while_the_rest_is_approved(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    c = await drafted_campaign(client, alice)
    await add_member(alice, bob, Role.reviewer)
    reviewer = as_member(bob, alice)
    await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    first, second = await posts(client, alice, c["id"])
    url = f"{API}/content/{first['id']}/request-changes"

    # One post, with its own comment (a comment is required for a single post).
    res = await client.post(url, headers=reviewer)
    assert res.status_code == 422 and res.json()["error"]["code"] == "comment_required"
    res = await client.post(url, json={"comment": "Use the winter photo."}, headers=reviewer)
    assert res.status_code == 200
    assert (res.json()["status"], res.json()["review_comment"]) == (
        "draft",
        "Use the winter photo.",
    )
    camp = (await client.get(f"{API}/campaigns/{c['id']}", headers=alice.headers)).json()
    assert (camp["review_state"], camp["in_review_count"], camp["sent_back_count"]) == (
        "in_review",
        1,
        1,
    )
    mine = (await client.get(f"{API}/notifications", headers=alice.headers)).json()["items"]
    assert mine[0]["message"] == (
        f"Changes requested on “{first['title']}” in campaign “Monsoon launch”"
    )
    assert mine[0]["link"] == "/changes"

    # The rest is approved; the sent-back post waits for the editor.
    res = await client.post(f"{API}/campaigns/{c['id']}/approve", headers=reviewer)
    assert res.json()["review_state"] == "changes_requested"
    statuses = {p["id"]: p["status"] for p in await posts(client, alice, c["id"])}
    assert statuses == {first["id"]: "draft", second["id"]: "approved"}
    latest = (await client.get(f"{API}/notifications", headers=alice.headers)).json()["items"][0]
    assert latest["message"] == (
        "1 post of campaign “Monsoon launch” approved; 1 post still needs your changes"
    )

    # Fixed and sent again: only that post is back in review, then approved.
    res = await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    assert (res.json()["review_state"], res.json()["in_review_count"]) == ("in_review", 1)
    res = await client.post(f"{API}/campaigns/{c['id']}/approve", headers=reviewer)
    assert (res.json()["review_state"], res.json()["approved_count"]) == ("approved", 2)


async def test_a_post_with_validation_errors_blocks_the_send(
    client: AsyncClient, alice: Account
) -> None:
    c = await drafted_campaign(client, alice)
    first = (await posts(client, alice, c["id"]))[0]
    payload = {**first["current"], "body": "Now with guaranteed results."}
    await client.patch(
        f"{API}/content/{first['id']}", json={"payload": payload}, headers=alice.headers
    )
    c = (await client.get(f"{API}/campaigns/{c['id']}", headers=alice.headers)).json()
    assert c["blocked_count"] == 1
    res = await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    assert res.status_code == 409
    err = res.json()["error"]
    assert err["code"] == "validation_failed" and err["details"]["posts"] == [first["title"]]
    assert {p["status"] for p in await posts(client, alice, c["id"])} == {"draft"}


async def test_roles_send_and_decide(client: AsyncClient, alice: Account, bob: Account) -> None:
    c = await drafted_campaign(client, alice)
    await add_member(alice, bob, Role.reviewer)
    reviewer = as_member(bob, alice)
    res = await client.post(f"{API}/campaigns/{c['id']}/submit", headers=reviewer)
    assert res.status_code == 403
    await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    # The same person as an editor: editors send, they don't approve.
    changed = await client.patch(
        f"{API}/workspace/members/{bob.user_id}", json={"role": "editor"}, headers=alice.headers
    )
    assert changed.status_code == 200, changed.text
    res = await client.post(f"{API}/campaigns/{c['id']}/approve", headers=as_member(bob, alice))
    assert res.status_code == 403


async def test_approving_the_campaign_approves_every_post_and_resumes_the_run(
    client: AsyncClient, alice: Account, bob: Account, fakes: FakePool
) -> None:
    c = await drafted_campaign(client, alice)
    await add_member(alice, bob, Role.reviewer)
    await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    res = await client.post(f"{API}/campaigns/{c['id']}/approve", headers=as_member(bob, alice))
    assert res.status_code == 200
    done = res.json()
    assert (done["review_state"], done["approved_count"], done["in_review_count"]) == (
        "approved",
        2,
        0,
    )
    assert {p["status"] for p in await posts(client, alice, c["id"])} == {"approved"}
    # The paused agent run continues to its schedule proposal.
    _, args, kw = fakes.calls[-1]
    assert args == (c["run_id"],) and kw["resume"]["action"] == "approve"
    assert await run_workflow(uuid.UUID(c["run_id"]), resume=kw["resume"]) == "completed"
    run = (await client.get(f"{API}/workflows/runs/{c['run_id']}", headers=alice.headers)).json()
    assert len(run["schedule_proposal"]) == 2
    approval = next(s for s in run["steps"] if s["node"] == "human_approval")
    assert approval["output_summary"] == "Approved · 2 posts ready to schedule"
    # The editor hears about it.
    mine = (await client.get(f"{API}/notifications", headers=alice.headers)).json()["items"]
    assert mine[0]["message"].startswith("Campaign “Monsoon launch” was approved")


async def test_sending_back_returns_every_post_with_one_comment(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    c = await drafted_campaign(client, alice)
    await add_member(alice, bob, Role.reviewer)
    await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    ask = "Mention the free Saturday workshop in every post."
    res = await client.post(
        f"{API}/campaigns/{c['id']}/request-changes",
        json={"comment": ask},
        headers=as_member(bob, alice),
    )
    back = res.json()
    assert (back["review_state"], back["review_comment"], back["draft_count"]) == (
        "changes_requested",
        ask,
        2,
    )
    items = await posts(client, alice, c["id"])
    assert {(p["status"], p["review_comment"]) for p in items} == {("draft", ask)}
    mine = (await client.get(f"{API}/notifications", headers=alice.headers)).json()["items"]
    assert mine[0]["link"] == "/changes"
    assert mine[0]["message"] == "Changes requested on campaign “Monsoon launch”"
    # Before that, the agents told the editor the drafts were ready to check.
    assert mine[-1]["link"] == f"/campaigns/{c['id']}"
    assert mine[-1]["message"] == (
        "Drafts for campaign “Monsoon launch” are ready: check them and send the campaign for review"
    )
    # Fixed and sent again: back in review as one package.
    res = await client.post(f"{API}/campaigns/{c['id']}/submit", headers=alice.headers)
    assert res.json()["review_state"] == "in_review"
    assert {p["review_comment"] for p in await posts(client, alice, c["id"])} == {None}


async def test_nothing_to_decide_before_the_send(client: AsyncClient, alice: Account) -> None:
    c = await drafted_campaign(client, alice)
    res = await client.post(f"{API}/campaigns/{c['id']}/approve", headers=alice.headers)
    assert res.status_code == 409
    assert res.json()["error"]["message"] == "This campaign hasn't been sent for review yet"
