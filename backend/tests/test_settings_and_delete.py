"""Renaming the workspace (owner) and deleting a post that hasn't gone out yet."""

import uuid
from typing import Any

from httpx import AsyncClient
from sqlalchemy import func, select, update

from app.core.audit import AuditLog
from app.core.db import get_sessionmaker
from app.core.storage import MemoryStore, get_store
from app.modules.competitors.models import ContentIdea
from app.modules.content.models import ContentAsset, ContentStatusHistory, ContentVersion
from app.modules.workspaces.models import Role, WorkspaceMember
from tests.conftest import Account
from tests.test_brands import add_member, as_member
from tests.test_content import GOOD, SeqLLM, generate

API = "/api/v1"


# ---------- rename the workspace ----------
async def test_owner_renames_the_workspace(client: AsyncClient, alice: Account) -> None:
    res = await client.patch(
        f"{API}/workspace", json={"name": "  Alice & Co  "}, headers=alice.headers
    )
    assert res.status_code == 200, res.text
    ws = res.json()
    assert ws["name"] == "Alice & Co" and ws["role"] == "owner" and ws["id"] == alice.workspace_id
    me = (await client.get(f"{API}/me", headers=alice.headers)).json()
    assert me["workspaces"][0]["name"] == "Alice & Co"

    async with get_sessionmaker()() as s:
        row = await s.scalar(
            select(AuditLog).where(AuditLog.entity == "workspace", AuditLog.action == "rename")
        )
    assert row is not None
    assert row.diff == {"name": {"from": "Alice Studio", "to": "Alice & Co"}}


async def test_workspace_name_is_checked(client: AsyncClient, alice: Account) -> None:
    for name in ("   ", "", "x" * 81):
        res = await client.patch(f"{API}/workspace", json={"name": name}, headers=alice.headers)
        assert res.status_code == 422, name
        assert res.json()["error"]["details"][0]["loc"] == ["body", "name"]
    res = await client.patch(f"{API}/workspace", json={"name": "x" * 80}, headers=alice.headers)
    assert res.status_code == 200


async def test_only_the_owner_renames(client: AsyncClient, alice: Account, bob: Account) -> None:
    await add_member(alice, bob, Role.editor)
    res = await client.patch(
        f"{API}/workspace", json={"name": "Taken over"}, headers=as_member(bob, alice)
    )
    assert res.status_code == 403
    me = (await client.get(f"{API}/me", headers=alice.headers)).json()
    assert me["workspaces"][0]["name"] == "Alice Studio"


# ---------- delete a post ----------
async def _count(column: Any, content_id: uuid.UUID) -> int:
    async with get_sessionmaker()() as s:
        return int(await s.scalar(select(func.count(column)).where(column == content_id)) or 0)


async def test_delete_a_draft_with_its_history_and_images(
    client: AsyncClient, alice: Account
) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    cid = uuid.UUID(item["id"])
    url = f"{API}/content/{item['id']}"
    await client.patch(
        url, json={"payload": {**item["current"], "hook": "New."}}, headers=alice.headers
    )
    await client.post(f"{url}/submit", headers=alice.headers)  # a status-history row
    store = get_store()
    assert isinstance(store, MemoryStore)
    prefix = f"content/{alice.workspace_id}/{item['id']}/"
    assert any(k.startswith(prefix) for k in store.objects)  # the post's image
    assert await _count(ContentVersion.content_id, cid) == 2
    assert await _count(ContentStatusHistory.content_id, cid) >= 1
    async with get_sessionmaker()() as s:
        idea = ContentIdea(
            workspace_id=uuid.UUID(alice.workspace_id),
            brand_id=uuid.UUID(alice.brand_id),
            title="Behind the scenes",
            status="used",
            content_id=cid,
        )
        s.add(idea)
        await s.commit()
        idea_id = idea.id

    res = await client.delete(url, headers=alice.headers)
    assert res.status_code == 204, res.text
    assert (await client.get(url, headers=alice.headers)).status_code == 404
    assert (await client.delete(url, headers=alice.headers)).status_code == 404
    assert await _count(ContentVersion.content_id, cid) == 0
    assert await _count(ContentStatusHistory.content_id, cid) == 0
    assert not any(k.startswith(prefix) for k in store.objects)
    async with get_sessionmaker()() as s:
        again = await s.get(ContentIdea, idea_id)
        assert again is not None and again.content_id is None and again.status == "new"
        row = await s.scalar(
            select(AuditLog).where(AuditLog.entity == "content", AuditLog.action == "delete")
        )
    assert row is not None and row.entity_id == cid and str(row.actor_id) == alice.user_id
    assert row.diff and row.diff["status"] == "in_review"


async def test_published_posts_cant_be_deleted(client: AsyncClient, alice: Account) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    async with get_sessionmaker()() as s:
        await s.execute(
            update(ContentAsset)
            .where(ContentAsset.id == uuid.UUID(item["id"]))
            .values(status="published")
        )
        await s.commit()
    res = await client.delete(f"{API}/content/{item['id']}", headers=alice.headers)
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "already_published"
    assert (
        await client.get(f"{API}/content/{item['id']}", headers=alice.headers)
    ).status_code == 200


async def test_who_can_delete(client: AsyncClient, alice: Account, bob: Account) -> None:
    item = await generate(client, alice, SeqLLM(GOOD))
    url = f"{API}/content/{item['id']}"
    assert (await client.delete(url, headers=bob.headers)).status_code == 404  # other workspace
    await add_member(alice, bob, Role.reviewer)
    assert (await client.delete(url, headers=as_member(bob, alice))).status_code == 403
    async with get_sessionmaker()() as s:
        await s.execute(
            update(ContentAsset)
            .where(ContentAsset.id == uuid.UUID(item["id"]))
            .values(status="scheduled")
        )
        await s.commit()
    async with get_sessionmaker()() as s:
        await s.execute(
            update(WorkspaceMember)
            .where(WorkspaceMember.user_id == uuid.UUID(bob.user_id))
            .where(WorkspaceMember.workspace_id == uuid.UUID(alice.workspace_id))
            .values(role=Role.editor)
        )
        await s.commit()
    assert (await client.delete(url, headers=as_member(bob, alice))).status_code == 204
