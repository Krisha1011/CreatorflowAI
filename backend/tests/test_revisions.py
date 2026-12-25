"""Reviewer requests changes -> editor clicks "Revise with AI" -> agent rewrite -> editor
checks the new version -> sends it for review again."""

import uuid
from typing import Any

from httpx import AsyncClient

from app.ai.agents.runner import run_workflow
from app.ai.llm import provider
from app.modules.workspaces.models import Role
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member
from tests.test_content import BAD, GOOD, GOOD_ANY, SeqLLM, generate
from tests.test_workflows import STRATEGY, start_campaign

API = "/api/v1"
FIXED = {**GOOD, "body": "Hand-poured soy wax. Burns for about 45 hours."}
ASK = "Mention the 45-hour burn time."


async def sent_back(client: AsyncClient, acct: Account, comment: str = ASK) -> dict[str, Any]:
    item = await generate(client, acct, SeqLLM(GOOD))
    url = f"{API}/content/{item['id']}"
    await client.post(f"{url}/submit", headers=acct.headers)
    res = await client.post(
        f"{url}/request-changes", json={"comment": comment}, headers=acct.headers
    )
    assert res.json()["status"] == "draft"
    return dict(res.json())


async def revise(client: AsyncClient, acct: Account, cid: str, **body: Any) -> Any:
    return await client.post(f"{API}/content/{cid}/revise", json=body or None, headers=acct.headers)


async def test_revise_with_ai_rewrites_from_the_reviewers_comment(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    item = await sent_back(client, alice)
    res = await revise(client, alice, item["id"])
    assert res.status_code == 202
    run_id = res.json()["run_id"]
    assert fakes.calls[-1][0] == "run_workflow_job"

    llm = SeqLLM(FIXED)
    provider.set_llm(llm)
    assert await run_workflow(uuid.UUID(run_id)) == "completed"
    [call] = llm.calls
    assert (
        "<reviewer_feedback>\nMention the 45-hour burn time.\n</reviewer_feedback>" in call["user"]
    )
    assert GOOD["body"] in call["user"]  # the current draft is shown to the model

    after = (await client.get(f"{API}/content/{item['id']}", headers=alice.headers)).json()
    assert after["status"] == "draft"  # the editor checks it before it goes back
    assert after["current"]["body"] == FIXED["body"]
    assert after["review_comment"] == ASK  # still visible next to the rewrite
    assert after["ai_revision"]["feedback"] == ASK and after["ai_revision"]["version"] == 2
    v2, v1 = after["versions"]
    assert (v2["version"], v2["edited_by_user"], v2["author"]) == (
        2,
        False,
        "Content Creation Agent",
    )
    assert v1["payload"]["body"] == GOOD["body"]

    run = (await client.get(f"{API}/workflows/runs/{run_id}", headers=alice.headers)).json()
    assert run["intent"] == "revise" and run["title"].startswith("Revision: ")
    assert [s["node"] for s in run["steps"]] == [
        "supervisor",
        "brand_intelligence",
        "content_creation",
        "validation",
        "save_drafts",
        "creative_asset",
    ]
    assert [d["id"] for d in run["drafts"]] == [item["id"]]

    sent = await client.post(f"{API}/content/{item['id']}/submit", headers=alice.headers)
    assert sent.json()["status"] == "in_review" and sent.json()["review_comment"] is None


async def test_editor_note_is_added_and_errors_still_get_fixed(
    client: AsyncClient, alice: Account
) -> None:
    item = await sent_back(client, alice)
    run_id = (await revise(client, alice, item["id"], note="Keep it under 3 lines.")).json()[
        "run_id"
    ]
    llm = SeqLLM(BAD, FIXED)  # the rewrite breaks a brand rule, the fix pass repairs it
    provider.set_llm(llm)
    await run_workflow(uuid.UUID(run_id))
    assert "Editor's note: Keep it under 3 lines." in llm.calls[0]["user"]
    assert "broke these rules" in llm.calls[1]["user"]
    after = (await client.get(f"{API}/content/{item['id']}", headers=alice.headers)).json()
    assert after["validation"]["errors"] == [] and after["current"]["body"] == FIXED["body"]


async def test_revise_rules(client: AsyncClient, alice: Account, bob: Account) -> None:
    fresh = await generate(client, alice, SeqLLM(GOOD))
    res = await revise(client, alice, fresh["id"])
    assert res.status_code == 422 and res.json()["error"]["code"] == "nothing_to_revise"
    assert (await revise(client, alice, fresh["id"], note="Shorter please")).status_code == 202

    item = await sent_back(client, alice)
    assert (await revise(client, alice, item["id"])).status_code == 202
    busy = await revise(client, alice, item["id"])
    assert busy.status_code == 409 and busy.json()["error"]["code"] == "revision_running"

    await client.post(f"{API}/content/{item['id']}/submit", headers=alice.headers)
    res = await revise(client, alice, item["id"])
    assert res.status_code == 409  # only drafts

    assert (await revise(client, bob, item["id"])).status_code == 404  # other workspace
    await add_member(alice, bob, Role.reviewer)
    res = await client.post(f"{API}/content/{item['id']}/revise", headers=as_member(bob, alice))
    assert res.status_code == 403  # reviewers ask; editors revise


async def test_a_new_change_request_replaces_the_old_ai_revision(
    client: AsyncClient, alice: Account
) -> None:
    item = await sent_back(client, alice)
    run_id = (await revise(client, alice, item["id"])).json()["run_id"]
    provider.set_llm(SeqLLM(FIXED))
    await run_workflow(uuid.UUID(run_id))
    url = f"{API}/content/{item['id']}"
    await client.post(f"{url}/submit", headers=alice.headers)
    again = await client.post(
        f"{url}/request-changes", json={"comment": "Add a call to action."}, headers=alice.headers
    )
    assert again.json()["ai_revision"] is None
    assert again.json()["review_comment"] == "Add a call to action."


async def test_campaign_drafts_sent_back_can_be_revised(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    provider.set_llm(SeqLLM(STRATEGY, GOOD_ANY))
    run = await start_campaign(client, alice)
    await run_workflow(uuid.UUID(run["id"]))
    run = (await client.get(f"{API}/workflows/runs/{run['id']}", headers=alice.headers)).json()
    await client.post(f"{API}/campaigns/{run['campaign_id']}/submit", headers=alice.headers)
    await client.post(
        f"{API}/workflows/runs/{run['id']}/request-changes",
        json={"comment": ASK},
        headers=alice.headers,
    )
    await run_workflow(uuid.UUID(run["id"]), resume=fakes.calls[-1][2]["resume"])
    done = (await client.get(f"{API}/workflows/runs/{run['id']}", headers=alice.headers)).json()
    first = done["drafts"][0]
    assert first["status"] == "draft" and first["review_comment"] == ASK

    rev = (await revise(client, alice, first["id"])).json()
    provider.set_llm(SeqLLM(FIXED))
    assert await run_workflow(uuid.UUID(rev["run_id"])) == "completed"
    after = (await client.get(f"{API}/content/{first['id']}", headers=alice.headers)).json()
    assert after["current"]["body"] == FIXED["body"]
    assert after["campaign_id"] == run["campaign_id"]
