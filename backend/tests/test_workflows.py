"""Phase 5: the LangGraph agent workflow (campaign runs, approval interrupt, resume)."""

import asyncio
import uuid
from datetime import datetime
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.ai.agents import tools
from app.ai.agents.runner import run_workflow
from app.ai.llm import provider
from app.ai.llm.provider import LLMError
from app.core.db import get_sessionmaker
from app.modules.content.models import LLMCall
from app.modules.workflows.models import WorkflowRun
from app.modules.workspaces.models import Role
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member
from tests.test_content import GOOD_ANY, SeqLLM

API = "/api/v1"
STRATEGY = {
    "theme": "Monsoon evenings at home",
    "pillars": ["Product", "Ritual"],
    "posts": [
        {"angle": "Story", "brief": "Rainy evening, Monsoon Petrichor on the shelf."},
        {"angle": "Founder insight", "brief": "Why we pour in small batches."},
    ],
}
CAMPAIGN = {
    "intent": "campaign",
    "objective": "Launch the Monsoon Petrichor candle for the rainy season",
    "channels": ["instagram"],
    "posts": 2,
    "tone": "Storytelling",
    "goal": "Product promotion",
}


async def start_campaign(client: AsyncClient, acct: Account, **over: Any) -> dict[str, Any]:
    res = await client.post(
        f"{API}/workflows/runs",
        json={"brand_id": acct.brand_id, **CAMPAIGN, **over},
        headers=acct.headers,
    )
    assert res.status_code == 202, res.text
    data: dict[str, Any] = res.json()
    return data


async def get_run(client: AsyncClient, acct: Account, run_id: str) -> dict[str, Any]:
    data: dict[str, Any] = (
        await client.get(f"{API}/workflows/runs/{run_id}", headers=acct.headers)
    ).json()
    return data


async def paused_campaign(client: AsyncClient, acct: Account) -> dict[str, Any]:
    provider.set_llm(SeqLLM(STRATEGY, GOOD_ANY))
    run = await start_campaign(client, acct)
    assert await run_workflow(uuid.UUID(run["id"])) == "awaiting_approval"
    return await get_run(client, acct, run["id"])


async def send_campaign(client: AsyncClient, acct: Account, run: dict[str, Any]) -> None:
    """The editor checks the drafts, then sends the whole campaign for review."""
    res = await client.post(f"{API}/campaigns/{run['campaign_id']}/submit", headers=acct.headers)
    assert res.status_code == 200, res.text


async def test_campaign_runs_every_agent_and_pauses_for_approval(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    run = await paused_campaign(client, alice)
    [(fn, args, _)] = fakes.calls
    assert fn == "run_workflow_job" and args == (run["id"],)

    assert run["status"] == "awaiting_approval" and run["approval_status"] == "pending"
    assert run["title"].startswith("Campaign · 2 posts")
    nodes = [(s["node"], s["status"]) for s in run["steps"]]
    assert nodes == [
        ("supervisor", "completed"),
        ("brand_intelligence", "completed"),
        ("content_strategy", "completed"),
        ("content_creation", "completed"),
        ("validation", "completed"),
        ("save_drafts", "completed"),
        ("creative_asset", "completed"),
        ("human_approval", "running"),
    ]
    assert run["strategy"]["theme"] == "Monsoon evenings at home"
    # Instagram alternates captions and carousels; the drafts wait for the editor to send
    # the campaign.
    assert [(d["platform"], d["format"], d["status"]) for d in run["drafts"]] == [
        ("instagram", "social_caption", "draft"),
        ("instagram", "carousel_outline", "draft"),
    ]
    # A run started from the AI Agents page gets its own campaign.
    assert run["campaign_id"] and all(d["campaign_id"] == run["campaign_id"] for d in run["drafts"])
    camp = (await client.get(f"{API}/campaigns/{run['campaign_id']}", headers=alice.headers)).json()
    assert camp["name"] == CAMPAIGN["objective"] and camp["run_id"] == run["id"]
    assert (camp["objective"], camp["review_state"], camp["draft_count"]) == (
        "Sales / conversion",
        "not_sent",
        2,
    )
    assert run["total_tokens"] == 3 * 1200 and run["llm_calls"] == 3
    # The cost is split between the text model and the image model.
    assert run["text_cost_usd"] > 0
    assert run["text_cost_usd"] + run["image_cost_usd"] == pytest.approx(run["cost_usd"], abs=1e-5)
    creation = next(s for s in run["steps"] if s["node"] == "content_creation")
    assert creation["tokens_in"] == 2000 and creation["output_summary"] == "Wrote 2 drafts"
    # The strategy's angle reached the writer.
    async with get_sessionmaker()() as s:
        calls = (
            await s.scalars(
                select(LLMCall)
                .where(LLMCall.purpose != "image_generate")
                .order_by(LLMCall.created_at)
            )
        ).all()
    assert [c.node for c in calls] == ["content_strategy", "content_creation", "content_creation"]
    assert all(c.run_id == uuid.UUID(run["id"]) for c in calls)


async def test_approval_resumes_the_graph_to_a_schedule_proposal(
    client: AsyncClient, alice: Account, bob: Account, fakes: FakePool
) -> None:
    run = await paused_campaign(client, alice)
    await add_member(alice, bob, Role.reviewer)
    await send_campaign(client, alice, run)
    res = await client.post(
        f"{API}/workflows/runs/{run['id']}/approve", headers=as_member(bob, alice)
    )
    assert res.status_code == 202 and res.json()["status"] == "queued"
    _, args, kw = fakes.calls[-1]
    assert args == (run["id"],) and kw["resume"]["action"] == "approve"
    assert kw["_job_id"] == f"run:{run['id']}:resume"

    assert await run_workflow(uuid.UUID(run["id"]), resume=kw["resume"]) == "completed"
    done = await get_run(client, alice, run["id"])
    assert done["status"] == "completed" and done["approval_status"] == "approved"
    assert [d["status"] for d in done["drafts"]] == ["approved", "approved"]
    nodes = [(s["node"], s["status"]) for s in done["steps"]]
    assert nodes[-2:] == [("human_approval", "completed"), ("calendar", "completed")]
    assert len([n for n, _ in nodes if n == "human_approval"]) == 1  # step row reused
    slots = done["schedule_proposal"]
    assert [p["content_id"] for p in slots] == [d["id"] for d in done["drafts"]]
    first, second = (datetime.fromisoformat(p["slot"]) for p in slots)
    assert (second.date() - first.date()).days == 1  # one post per day
    # Best local time per platform, in the workspace time zone (Asia/Kolkata).
    assert (first.hour, first.minute, second.hour, second.minute) == (18, 30, 18, 30)
    assert first.utcoffset() is not None and first.utcoffset().total_seconds() == 19800
    assert done["duration_ms"] is not None


async def test_request_changes_sends_drafts_back_and_ends_the_run(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    run = await paused_campaign(client, alice)
    await send_campaign(client, alice, run)
    res = await client.post(
        f"{API}/workflows/runs/{run['id']}/request-changes",
        json={"comment": "Mention the 45-hour burn time."},
        headers=alice.headers,
    )
    assert res.status_code == 202
    resume = fakes.calls[-1][2]["resume"]
    assert await run_workflow(uuid.UUID(run["id"]), resume=resume) == "completed"
    done = await get_run(client, alice, run["id"])
    assert done["approval_status"] == "changes_requested"
    assert done["review_comment"] == "Mention the 45-hour burn time."
    assert [d["status"] for d in done["drafts"]] == ["draft", "draft"]
    assert all(d["review_comment"] == "Mention the 45-hour burn time." for d in done["drafts"])
    assert "calendar" not in [s["node"] for s in done["steps"]]
    assert done["schedule_proposal"] == []


async def test_only_reviewers_decide_and_only_paused_runs(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    run = await paused_campaign(client, alice)
    await add_member(alice, bob, Role.editor)
    url = f"{API}/workflows/runs/{run['id']}"
    early = await client.post(f"{url}/approve", headers=alice.headers)
    assert early.status_code == 409  # nothing to decide until the campaign is sent
    assert early.json()["error"]["message"] == "This campaign hasn't been sent for review yet"
    await send_campaign(client, alice, run)
    assert (await client.post(f"{url}/approve", headers=as_member(bob, alice))).status_code == 403
    assert (await client.post(f"{url}/approve", headers=alice.headers)).status_code == 202
    again = await client.post(f"{url}/approve", headers=alice.headers)
    assert again.status_code == 409 and again.json()["error"]["code"] == "invalid_transition"


async def test_a_paused_run_ignores_retries_without_a_decision(
    client: AsyncClient, alice: Account
) -> None:
    run = await paused_campaign(client, alice)
    assert await run_workflow(uuid.UUID(run["id"])) == "awaiting_approval"


async def test_a_crashed_run_resumes_from_its_checkpoint(
    client: AsyncClient, alice: Account
) -> None:
    """Exit checklist: kill the worker mid-run, restart, and it continues where it was."""
    provider.set_llm(SeqLLM(STRATEGY, asyncio.CancelledError()))
    run = await start_campaign(client, alice)
    with pytest.raises(asyncio.CancelledError):  # the worker process "dies" while drafting
        await run_workflow(uuid.UUID(run["id"]))
    mid = await get_run(client, alice, run["id"])
    assert mid["status"] == "running"
    assert [s["node"] for s in mid["steps"] if s["status"] == "completed"] == [
        "supervisor",
        "brand_intelligence",
        "content_strategy",
    ]

    llm = SeqLLM(GOOD_ANY)
    provider.set_llm(llm)
    assert await run_workflow(uuid.UUID(run["id"])) == "awaiting_approval"
    assert len(llm.calls) == 2  # only the two drafts: strategy came from the checkpoint
    done = await get_run(client, alice, run["id"])
    creation = [s for s in done["steps"] if s["node"] == "content_creation"]
    assert len(creation) == 1 and creation[0]["status"] == "completed"  # row reused


async def test_runs_are_bounded_by_an_llm_call_budget(client: AsyncClient, alice: Account) -> None:
    provider.set_llm(SeqLLM(STRATEGY, GOOD_ANY))
    run = await start_campaign(client, alice)
    async with get_sessionmaker()() as s:
        row = await s.get(WorkflowRun, uuid.UUID(run["id"]))
        assert row is not None
        row.llm_calls = 25
        await s.commit()
    assert await run_workflow(uuid.UUID(run["id"])) == "failed"
    failed = await get_run(client, alice, run["id"])
    assert "limit of 25 model calls" in failed["error"]


async def test_strategy_failure_fails_the_run_on_that_step(
    client: AsyncClient, alice: Account
) -> None:
    provider.set_llm(SeqLLM(LLMError("LLM API error 503: overloaded")))
    run = await start_campaign(client, alice)
    assert await run_workflow(uuid.UUID(run["id"])) == "failed"
    failed = await get_run(client, alice, run["id"])
    assert [s["node"] for s in failed["steps"] if s["status"] == "failed"] == ["content_strategy"]
    assert failed["drafts"] == []


def test_tools_are_allowlisted_per_agent() -> None:
    tools.check("calendar", "propose_slots")
    with pytest.raises(tools.ToolNotAllowed):
        tools.check("content_creation", "propose_slots")  # writers can't schedule
    with pytest.raises(tools.ToolNotAllowed):
        tools.check("calendar", "save_draft")


async def test_list_filter_and_tenancy(client: AsyncClient, alice: Account, bob: Account) -> None:
    run = await paused_campaign(client, alice)
    items = (
        await client.get(f"{API}/workflows/runs?status=awaiting_approval", headers=alice.headers)
    ).json()["items"]
    assert [r["id"] for r in items] == [run["id"]]
    assert (
        await client.get(f"{API}/workflows/runs?status=completed", headers=alice.headers)
    ).json()["items"] == []
    assert (
        await client.get(f"{API}/workflows/runs?status=nope", headers=alice.headers)
    ).status_code == 422
    assert (await client.get(f"{API}/workflows/runs", headers=bob.headers)).json()["items"] == []
    url = f"{API}/workflows/runs/{run['id']}"
    assert (await client.get(url, headers=bob.headers)).status_code == 404
    assert (await client.post(f"{url}/approve", headers=bob.headers)).status_code == 404


async def test_campaign_validation(client: AsyncClient, alice: Account, bob: Account) -> None:
    url = f"{API}/workflows/runs"
    body = {"brand_id": alice.brand_id, **CAMPAIGN}
    for bad in ({"posts": 9}, {"channels": []}, {"objective": "short"}, {"intent": "insights"}):
        res = await client.post(url, json={**body, **bad}, headers=alice.headers)
        assert res.status_code == 422, bad
    assert (await client.post(url, json=body, headers=bob.headers)).status_code == 404
    await add_member(alice, bob, Role.reviewer)
    res = await client.post(url, json=body, headers=as_member(bob, alice))
    assert res.status_code == 403


class _Counting(SeqLLM):
    """Records the user prompt of every drafting call (to see the strategy reached it)."""


async def test_strategy_angles_reach_the_writers(client: AsyncClient, alice: Account) -> None:
    llm = _Counting(STRATEGY, GOOD_ANY)
    provider.set_llm(llm)
    run = await start_campaign(client, alice)
    await run_workflow(uuid.UUID(run["id"]))
    drafting = [c["user"] for c in llm.calls[1:]]
    assert any("Angle: Story" in u for u in drafting)
    assert any("Angle: Founder insight" in u for u in drafting)


async def test_only_the_owner_sees_what_runs_cost(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    run = await paused_campaign(client, alice)
    assert run["cost_usd"] is not None
    await add_member(alice, bob, Role.editor)
    editor = as_member(bob, alice)
    [listed] = (await client.get(f"{API}/workflows/runs", headers=editor)).json()["items"]
    detail = (await client.get(f"{API}/workflows/runs/{run['id']}", headers=editor)).json()
    for r in (listed, detail):
        assert r["total_tokens"] > 0  # the work is visible, the money isn't
        assert r["cost_usd"] is r["text_cost_usd"] is r["image_cost_usd"] is None
