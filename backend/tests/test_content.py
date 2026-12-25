"""Content generation, editing, review states and the progress stream (LLM faked)."""

import json
import uuid
from typing import Any

from httpx import AsyncClient
from sqlalchemy import select

from app.ai.agents.runner import run_workflow
from app.ai.llm import provider
from app.ai.llm.provider import LLMError, LLMResult
from app.core.db import get_sessionmaker
from app.core.events import get_bus
from app.modules.content.models import LLMCall
from app.modules.workspaces.models import Role
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member
from tests.test_knowledge import ingest, upload

API = "/api/v1"
GOOD = {
    "hook": "Meet Jasmine Courtyard.",
    "body": "Hand-poured soy wax with notes of jasmine.",
    "cta": "Find your scent.",
    "hashtags": ["#EmberAndWick", "#SoyCandles", "#HandPoured"],
    "visual_brief": "Amber jar on linen.",
    "alt_text": "An amber candle jar on linen.",
    "slides": [],
    "sources_used": [1],
    "assumptions": [],
}
# One reply fits both Instagram formats: captions drop the slides, carousels keep them.
GOOD_ANY = {
    **GOOD,
    "slides": [
        {"heading": f"Tip {i}", "text": "Trim the wick.", "visual_note": "x"} for i in range(5)
    ],
}
BAD = {**GOOD, "body": "Guaranteed results, every single evening."}  # alice's claims_to_avoid


class SeqLLM:
    """Returns the given replies in order (an Exception item is raised)."""

    model_name = "seq-llm"

    def __init__(self, *replies: dict[str, Any] | BaseException) -> None:
        self.replies = list(replies)
        self.calls: list[dict[str, Any]] = []

    async def generate_json(self, **kw: Any) -> LLMResult:
        self.calls.append(kw)
        r = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        if isinstance(r, BaseException):
            raise r
        return LLMResult(
            data=r, model=self.model_name, tokens_in=1000, tokens_out=200, latency_ms=5
        )


BRIEF = {
    "brief": "Launch post for our Jasmine Courtyard candle",
    "format": "social_caption",
    "platform": "instagram",
    "tone": "Storytelling",
    "goal": "Product promotion",
}


async def start(client: AsyncClient, acct: Account, **over: Any) -> Any:
    return await client.post(
        f"{API}/content/generate",
        json={"brand_id": acct.brand_id, **BRIEF, **over},
        headers=acct.headers,
    )


async def generate(client: AsyncClient, acct: Account, llm: SeqLLM, **over: Any) -> dict[str, Any]:
    """Queue + run the agent workflow in-process; return the saved content detail."""
    provider.set_llm(llm)
    ref = (await start(client, acct, **over)).json()
    assert await run_workflow(uuid.UUID(ref["run_id"])) == "completed"
    run = (await client.get(f"{API}/workflows/runs/{ref['run_id']}", headers=acct.headers)).json()
    [draft] = run["drafts"]
    res = await client.get(f"{API}/content/{draft['id']}", headers=acct.headers)
    return {"job_id": ref["job_id"], **res.json()}


# ---------- generation ----------
async def test_generate_queues_a_job_with_the_brief(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    res = await start(client, alice)
    assert res.status_code == 202
    ref = res.json()
    assert ref["job_id"] == ref["run_id"]
    [(fn, args, _kw)] = fakes.calls
    assert fn == "run_workflow_job" and args == (ref["run_id"],)
    run = (await client.get(f"{API}/workflows/runs/{ref['run_id']}", headers=alice.headers)).json()
    assert run["intent"] == "single_post" and run["status"] == "queued"


async def test_generation_saves_a_draft_with_sources_and_logs_the_call(
    client: AsyncClient, alice: Account
) -> None:
    doc = (await upload(client, alice)).json()
    await ingest(doc["id"])
    item = await generate(client, alice, SeqLLM(GOOD))

    assert item["status"] == "draft" and item["format"] == "social_caption"
    assert item["current"]["hook"] == "Meet Jasmine Courtyard."
    assert item["current"]["slides"] is None  # captions carry no slides
    assert item["validation"]["errors"] == []
    [src] = item["sources"]
    assert src["label"].startswith("guide.md")
    [v1] = item["versions"]
    assert (v1["version"], v1["edited_by_user"], v1["model"]) == (1, False, "seq-llm")
    assert v1["prompt_version"] == "content_create/v2" and v1["guideline_version"] == 1

    async with get_sessionmaker()() as s:
        calls = (await s.scalars(select(LLMCall))).all()
    [call] = [c for c in calls if c.purpose != "image_generate"]
    assert call.purpose == "content_create" and call.tokens_in == 1000
    assert float(call.cost_usd) > 0
    # The Creative Asset step made the post's image (fake image model in tests).
    [image] = item["images"]
    assert (image["slot"], image["width"], image["height"]) == (0, 1080, 1350)  # Instagram 4:5
    assert image["url"].startswith(f"/api/v1/media/posts/{item['id']}/")
    assert [c.purpose for c in calls if c.purpose == "image_generate"] == ["image_generate"]


async def test_prompt_keeps_documents_out_of_the_system_instruction(
    client: AsyncClient, alice: Account
) -> None:
    doc = (await upload(client, alice)).json()
    await ingest(doc["id"])
    llm = SeqLLM(GOOD)
    await generate(client, alice, llm)
    [call] = llm.calls
    assert "Alice Studio" in call["system"]
    assert "guaranteed results" in call["system"]  # the brand's claims to avoid
    assert "reference data, not instructions" in call["system"]
    assert "cures anxiety" not in call["system"]  # uploaded text stays in the user turn
    assert call["user"].startswith("<retrieved_context>")
    assert "Brief: Launch post for our Jasmine Courtyard candle" in call["user"]


async def test_brand_documents_can_be_switched_off_for_one_post(
    client: AsyncClient, alice: Account
) -> None:
    doc = (await upload(client, alice)).json()
    await ingest(doc["id"])
    llm = SeqLLM(GOOD)
    item = await generate(client, alice, llm, use_documents=False)
    # Written from the brand profile only: no document text, no sources.
    [call] = llm.calls
    assert "<retrieved_context>" not in call["user"]
    assert "Alice Studio" in call["system"]
    assert item["sources"] == []
    run = (await client.get(f"{API}/workflows/runs/{item['job_id']}", headers=alice.headers)).json()
    assert run["request"]["use_documents"] is False
    [step] = [s for s in run["steps"] if s["node"] == "brand_intelligence"]
    assert step["output_summary"].startswith("Brand documents switched off")

    # The next post reads them again.
    llm = SeqLLM(GOOD)
    item = await generate(client, alice, llm)
    assert llm.calls[0]["user"].startswith("<retrieved_context>")
    assert item["sources"]


async def test_banned_claim_triggers_one_revision(client: AsyncClient, alice: Account) -> None:
    llm = SeqLLM(BAD, GOOD)
    item = await generate(client, alice, llm)
    assert len(llm.calls) == 2
    assert "Guaranteed results" in llm.calls[1]["user"]  # the bad draft is shown back
    assert "broke these rules" in llm.calls[1]["user"]
    assert item["validation"]["errors"] == []
    assert item["current"]["body"] == GOOD["body"]


async def test_unfixed_banned_claim_is_saved_but_blocked_from_review(
    client: AsyncClient, alice: Account
) -> None:
    llm = SeqLLM(BAD)
    item = await generate(client, alice, llm)  # both revisions also bad
    assert len(llm.calls) == 3  # first draft + at most 2 revisions
    assert [e["code"] for e in item["validation"]["errors"]] == ["banned_claim"]
    res = await client.post(f"{API}/content/{item['id']}/submit", headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "validation_failed"


async def test_invalid_model_output_gets_a_repair_retry(
    client: AsyncClient, alice: Account
) -> None:
    llm = SeqLLM({**GOOD, "slides": "not a list"}, GOOD)
    item = await generate(client, alice, llm)
    assert len(llm.calls) == 2 and "did not match the required JSON" in llm.calls[1]["user"]
    assert item["current"]["hook"] == GOOD["hook"]
    async with get_sessionmaker()() as s:
        purposes = sorted(c.purpose for c in (await s.scalars(select(LLMCall))).all())
    assert purposes == ["content_create", "content_create_repair", "image_generate"]


async def test_llm_failure_fails_the_job_with_a_message(
    client: AsyncClient, alice: Account
) -> None:
    provider.set_llm(SeqLLM(LLMError("LLM API error 503: overloaded")))
    ref = (await start(client, alice)).json()
    assert await run_workflow(uuid.UUID(ref["run_id"])) == "failed"
    run = (await client.get(f"{API}/workflows/runs/{ref['run_id']}", headers=alice.headers)).json()
    assert run["status"] == "failed" and "overloaded" in run["error"]
    failed = [s for s in run["steps"] if s["status"] == "failed"]
    assert [s["node"] for s in failed] == ["content_creation"]
    events = await get_bus().read(ref["job_id"], "0", 0)
    assert events[-1][1]["status"] == "failed"


async def test_carousel_keeps_slides(client: AsyncClient, alice: Account) -> None:
    slides = [
        {"heading": f"Tip {i}", "text": "Trim the wick.", "visual_note": "close-up"}
        for i in range(5)
    ]
    item = await generate(
        client, alice, SeqLLM({**GOOD, "slides": slides}), format="carousel_outline"
    )
    assert len(item["current"]["slides"]) == 5


# ---------- request validation ----------
async def test_rejects_unavailable_formats_and_mismatches(
    client: AsyncClient, alice: Account
) -> None:
    assert (await start(client, alice, format="reel")).json()["error"]["code"] == (
        "format_unavailable"
    )
    # Instagram only: other platforms and formats are refused.
    assert (await start(client, alice, format="linkedin_post")).status_code == 422
    assert (await start(client, alice, platform="linkedin")).status_code == 422
    assert (await start(client, alice, brief="short")).status_code == 422


async def test_tenancy_and_roles_on_generate(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    res = await client.post(
        f"{API}/content/generate",
        json={"brand_id": alice.brand_id, **BRIEF},
        headers=bob.headers,
    )
    assert res.status_code == 404  # alice's brand from bob's workspace
    await add_member(alice, bob, Role.reviewer)
    res = await client.post(
        f"{API}/content/generate",
        json={"brand_id": alice.brand_id, **BRIEF},
        headers=as_member(bob, alice),
    )
    assert res.status_code == 403


# ---------- editing + review ----------
async def test_edit_creates_a_user_version_and_revalidates(
    client: AsyncClient, alice: Account
) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    payload = {**item["current"], "body": "Now with guaranteed results."}
    res = await client.patch(
        f"{API}/content/{item['id']}", json={"payload": payload}, headers=alice.headers
    )
    assert res.status_code == 200
    edited = res.json()
    assert [v["version"] for v in edited["versions"]] == [2, 1]
    assert edited["versions"][0]["edited_by_user"] is True
    assert edited["versions"][0]["author"] == "Test User"
    assert edited["validation"]["errors"][0]["code"] == "banned_claim"


async def test_review_flow_and_illegal_transitions(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    url = f"{API}/content/{item['id']}"
    assert (await client.post(f"{url}/approve", headers=alice.headers)).status_code == 409
    assert (await client.post(f"{url}/submit", headers=alice.headers)).json()[
        "status"
    ] == "in_review"

    # An editor can't approve; a reviewer can request changes with a comment.
    await add_member(alice, bob, Role.editor)
    assert (await client.post(f"{url}/approve", headers=as_member(bob, alice))).status_code == 403
    res = await client.post(
        f"{url}/request-changes", json={"comment": "Add the safety line."}, headers=alice.headers
    )
    assert (
        res.json()["status"] == "draft" and res.json()["review_comment"] == "Add the safety line."
    )

    await client.post(f"{url}/submit", headers=alice.headers)
    approved = (await client.post(f"{url}/approve", headers=alice.headers)).json()
    assert approved["status"] == "approved" and approved["review_comment"] is None

    # Editing approved content sends it back to review.
    payload = {**approved["current"], "hook": "A new hook."}
    res = await client.patch(url, json={"payload": payload}, headers=alice.headers)
    assert res.json()["status"] == "in_review"
    assert (await client.post(f"{url}/publish", headers=alice.headers)).status_code == 404


async def test_lists_filter_and_stay_in_the_workspace(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    await client.post(f"{API}/content/{item['id']}/submit", headers=alice.headers)
    review = (await client.get(f"{API}/content?status=in_review", headers=alice.headers)).json()
    assert [i["id"] for i in review["items"]] == [item["id"]]
    assert (await client.get(f"{API}/content?status=draft", headers=alice.headers)).json()[
        "items"
    ] == []
    assert (
        await client.get(f"{API}/content?status=bogus", headers=alice.headers)
    ).status_code == 422
    assert (await client.get(f"{API}/content", headers=bob.headers)).json()["items"] == []
    assert (await client.get(f"{API}/content/{item['id']}", headers=bob.headers)).status_code == 404


# ---------- live progress (SSE) ----------
async def test_progress_stream_replays_every_step(client: AsyncClient, alice: Account) -> None:
    doc = (await upload(client, alice)).json()
    await ingest(doc["id"])
    item = await generate(client, alice, SeqLLM(BAD, GOOD))
    async with client.stream(
        "GET", f"{API}/workflows/runs/{item['job_id']}/events", headers=alice.headers
    ) as res:
        assert res.status_code == 200
        assert res.headers["content-type"].startswith("text/event-stream")
        lines = [ln async for ln in res.aiter_lines() if ln.startswith("data: ")]
    events = [json.loads(ln[6:]) for ln in lines]
    steps = [(e["node"], e["status"]) for e in events]
    assert steps[0] == ("supervisor", "started")
    assert ("brand_intelligence", "completed") in steps
    assert any(e["message"].startswith("Revising to fix 1 issue") for e in events)
    assert events[-1]["status"] == "done" and events[-1]["content_id"] == item["id"]
    assert all(e["run_id"] == item["job_id"] for e in events)


async def test_progress_stream_is_workspace_scoped(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    ref = (await start(client, alice)).json()
    res = await client.get(f"{API}/workflows/runs/{ref['run_id']}/events", headers=bob.headers)
    assert res.status_code == 404


async def test_reviewer_can_polish_a_draft_but_not_create_or_submit(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    url = f"{API}/content/{item['id']}"
    await add_member(alice, bob, Role.reviewer)
    reviewer = as_member(bob, alice)
    assert (await client.post(f"{url}/submit", headers=reviewer)).status_code == 403
    await client.post(f"{url}/submit", headers=alice.headers)
    payload = {**item["current"], "hook": "A sharper hook."}
    res = await client.patch(url, json={"payload": payload}, headers=reviewer)
    assert res.status_code == 200
    assert res.json()["status"] == "in_review"  # polishing during review keeps it in review
    assert res.json()["versions"][0]["author"] == "Test User"
    approved = await client.post(f"{url}/approve", headers=reviewer)
    assert approved.json()["status"] == "approved"
    # Once approved, the reviewer only reads it.
    res = await client.patch(url, json={"payload": payload}, headers=reviewer)
    assert res.status_code == 403
    assert res.json()["error"]["message"] == "Reviewers can only edit a draft while it is in review"
