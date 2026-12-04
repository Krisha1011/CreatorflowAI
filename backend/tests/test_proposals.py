"""After onboarding: new documents, product photos and hand edits make the agent *propose*
profile changes. Nothing changes until the owner accepts."""

import uuid
from io import BytesIO
from typing import Any

from httpx import AsyncClient
from PIL import Image

from app.ai.agents import brand_update
from app.ai.agents.runner import run_workflow
from app.ai.llm import provider
from app.modules.workspaces.models import Role
from app.workers.worker import ingest_document_job
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member
from tests.test_knowledge import upload
from tests.test_onboarding import AgentLLM

API = "/api/v1"
FAQ = b"# FAQ\n\nShipping is free above \xe2\x82\xb9999 anywhere in India.\nEvery plushie is made by hand.\n"
UPDATE = {
    "proposals": [
        {
            "field": "notes",
            "action": "add",
            "value": "Shipping is free above ₹999.",
            "evidence": "Your FAQ says shipping is free above ₹999.",
        },
        {
            "field": "words_to_use",
            "action": "add",
            "value": "made by hand",
            "evidence": "The FAQ says every plushie is made by hand.",
        },
        # Not in the document: dropped by the same rule as onboarding.
        {
            "field": "notes",
            "action": "add",
            "value": "Guaranteed delivery in 2 days.",
            "evidence": "-",
        },
        # Already in the profile (any case): dropped.
        {
            "field": "claims_to_avoid",
            "action": "add",
            "value": "Guaranteed Results",
            "evidence": "dup",
        },
        {"field": "made_up", "action": "add", "value": "x", "evidence": "-"},
    ]
}


async def runs_of(fakes: FakePool) -> list[str]:
    return [args[0] for fn, args, _ in fakes.calls if fn == "run_workflow_job"]


async def proposals(client: AsyncClient, acct: Account) -> list[dict[str, Any]]:
    res = await client.get(f"{API}/brands/{acct.brand_id}/proposals", headers=acct.headers)
    assert res.status_code == 200, res.text
    items: list[dict[str, Any]] = res.json()["items"]
    return items


async def guidelines(client: AsyncClient, acct: Account) -> dict[str, Any]:
    data: dict[str, Any] = (
        await client.get(f"{API}/brands/{acct.brand_id}/guidelines", headers=acct.headers)
    ).json()
    return data


async def document_proposals(
    client: AsyncClient, acct: Account, fakes: FakePool, llm: AgentLLM
) -> list[dict[str, Any]]:
    provider.set_llm(llm)
    doc = (await upload(client, acct, FAQ, "faq.md", "faq")).json()
    _, args, _ = fakes.calls[-1]
    assert await ingest_document_job({}, args[0], doc["id"]) == "ready"
    [run_id] = await runs_of(fakes)
    assert await run_workflow(uuid.UUID(run_id)) == "completed"
    return await proposals(client, acct)


async def test_a_document_becomes_proposals_that_never_apply_themselves(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    g0 = await guidelines(client, alice)
    llm = AgentLLM(update=UPDATE)
    items = await document_proposals(client, alice, fakes, llm)
    assert "Shipping is free above ₹999" in llm.to(brand_update.SYSTEM)[0]["user"]
    by_field = {p["field"]: p for p in items}
    assert set(by_field) == {"notes", "words_to_use"}  # invented, duplicate, unknown: dropped
    assert by_field["notes"]["source"] == "document"
    assert by_field["notes"]["source_ref"] == "faq.md"
    assert by_field["notes"]["evidence"].startswith("Your FAQ says")
    assert by_field["words_to_use"]["proposed_value"][-1] == "made by hand"
    assert await guidelines(client, alice) == g0  # nothing applied

    # The run is in the Activity log.
    run = (await client.get(f"{API}/workflows/runs", headers=alice.headers)).json()["items"][0]
    assert run["intent"] == "brand_update" and run["status"] == "completed"

    # Accept one: a new guidelines version with just that change. Dismiss the other.
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/proposals/{by_field['notes']['id']}/accept",
        headers=alice.headers,
    )
    assert res.status_code == 200 and res.json()["status"] == "accepted"
    g1 = await guidelines(client, alice)
    assert g1["version"] == g0["version"] + 1
    assert "Shipping is free above ₹999." in g1["notes"]
    assert g1["words_to_use"] == g0["words_to_use"]
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/proposals/{by_field['words_to_use']['id']}/dismiss",
        headers=alice.headers,
    )
    assert res.json()["status"] == "dismissed"
    assert await proposals(client, alice) == []
    assert (await guidelines(client, alice))["version"] == g1["version"]
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/proposals/{by_field['notes']['id']}/accept",
        headers=alice.headers,
    )
    assert res.status_code == 409


async def test_accepting_keeps_edits_made_in_between(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    items = await document_proposals(client, alice, fakes, AgentLLM(update=UPDATE))
    words = next(p for p in items if p["field"] == "words_to_use")
    g = await guidelines(client, alice)
    body = {k: g[k] for k in g if k not in ("id", "brand_id", "version", "created_at")}
    body["words_to_use"] = [*g["words_to_use"], "slow craft"]
    assert (
        await client.put(
            f"{API}/brands/{alice.brand_id}/guidelines", json=body, headers=alice.headers
        )
    ).status_code == 200
    await client.post(
        f"{API}/brands/{alice.brand_id}/proposals/{words['id']}/accept", headers=alice.headers
    )
    after = (await guidelines(client, alice))["words_to_use"]
    assert "slow craft" in after and after[-1] == "made by hand"


async def test_edits_and_product_photos_queue_a_brand_check(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    g = await guidelines(client, alice)
    body = {k: g[k] for k in g if k not in ("id", "brand_id", "version", "created_at")}
    body["notes"] = "We only sell in India."
    await client.put(f"{API}/brands/{alice.brand_id}/guidelines", json=body, headers=alice.headers)
    assert len(await runs_of(fakes)) == 1
    # Saving without changes doesn't.
    await client.put(f"{API}/brands/{alice.brand_id}/guidelines", json=body, headers=alice.headers)
    assert len(await runs_of(fakes)) == 1

    buf = BytesIO()
    Image.new("RGB", (64, 64), (200, 120, 90)).save(buf, "PNG")
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/assets",
        files={"file": ("bunny.png", buf.getvalue(), "image/png")},
        data={"kind": "product", "name": "Bunny plushie"},
        headers=alice.headers,
    )
    assert res.status_code == 201, res.text
    runs = await runs_of(fakes)
    assert len(runs) == 2
    llm = AgentLLM(
        update={
            "proposals": [
                {
                    "field": "words_to_use",
                    "action": "add",
                    "value": "bunny plushie",
                    "evidence": "Your new product photo shows a crochet bunny.",
                }
            ]
        }
    )
    provider.set_llm(llm)
    assert await run_workflow(uuid.UUID(runs[1])) == "completed"
    assert llm.to(brand_update.SYSTEM)[0]["images"] == 1  # the model saw the photo
    [p] = await proposals(client, alice)
    assert p["source"] == "product_photo" and p["source_ref"] == "Bunny plushie"


async def test_only_the_owner_sees_and_decides_proposals(
    client: AsyncClient, alice: Account, bob: Account, fakes: FakePool
) -> None:
    items = await document_proposals(client, alice, fakes, AgentLLM(update=UPDATE))
    await add_member(alice, bob, Role.editor)
    editor = as_member(bob, alice)
    assert (
        await client.get(f"{API}/brands/{alice.brand_id}/proposals", headers=editor)
    ).status_code == 403
    res = await client.post(
        f"{API}/brands/{alice.brand_id}/proposals/{items[0]['id']}/accept", headers=editor
    )
    assert res.status_code == 403
    # Another workspace can't reach them either.
    res = await client.get(f"{API}/brands/{alice.brand_id}/proposals", headers=bob.headers)
    assert res.status_code == 404
