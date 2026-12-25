"""Deleting an account: the password check, what goes, and what a team keeps."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.core.db import get_sessionmaker
from app.core.storage import get_store
from app.modules.auth.deletion import clean_workspace, prefixes
from app.modules.auth.models import User
from app.modules.brands.models import Brand
from app.modules.jobs import service as jobs
from app.modules.workspaces.models import Role, Workspace
from app.workers.worker import WorkerSettings, clean_workspace_job
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member

API = "/api/v1"
PASSWORD = "Password123!"  # what make_account signs up with


async def count(model: type) -> int:
    async with get_sessionmaker()() as s:
        return int(await s.scalar(select(func.count()).select_from(model)) or 0)


async def test_a_wrong_password_deletes_nothing(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    res = await client.post(f"{API}/me/delete", json={"password": "nope"}, headers=alice.headers)
    assert res.status_code == 400 and res.json()["error"]["code"] == "wrong_password"
    assert (await client.get(f"{API}/me", headers=alice.headers)).status_code == 200
    assert fakes.calls == []


async def test_deletes_the_account_its_workspace_and_files(
    client: AsyncClient, alice: Account, bob: Account, fakes: FakePool
) -> None:
    store = get_store()
    folders = prefixes(alice.workspace_id, [alice.brand_id])
    for folder in folders:
        await store.put(f"{folder}x.jpg", b"x", "image/jpeg")
    await store.put(f"reels/{bob.workspace_id}/x.mp4", b"x", "video/mp4")

    res = await client.post(f"{API}/me/delete", json={"password": PASSWORD}, headers=alice.headers)
    assert res.status_code == 204
    # Signed out everywhere, and the login no longer works.
    assert (await client.get(f"{API}/me", headers=alice.headers)).status_code == 401
    again = await client.post(f"{API}/auth/refresh", json={"refresh_token": alice.refresh})
    assert again.status_code == 401
    async with get_sessionmaker()() as s:
        assert await s.get(User, uuid.UUID(alice.user_id)) is None
        assert await s.get(Workspace, uuid.UUID(alice.workspace_id)) is None
        assert await s.get(Brand, uuid.UUID(alice.brand_id)) is None

    # The worker clears the files: right away, and once more for a late render.
    assert [c[0] for c in fakes.calls] == ["clean_workspace_job"] * 2
    assert clean_workspace_job in WorkerSettings.functions
    args = fakes.calls[0][1]
    assert await clean_workspace_job({}, *args) == {"deleted": len(folders)}
    assert [k for k, _ in await store.listing("")] == [f"reels/{bob.workspace_id}/x.mp4"]
    # Bob is untouched.
    assert (await client.get(f"{API}/me", headers=bob.headers)).status_code == 200


async def test_files_of_a_living_workspace_are_never_cleaned(
    client: AsyncClient, alice: Account
) -> None:
    key = f"reels/{alice.workspace_id}/x.mp4"
    await get_store().put(key, b"x", "video/mp4")
    assert await clean_workspace(alice.workspace_id, [alice.brand_id], []) == 0
    assert await get_store().get(key) == b"x"


async def test_a_member_leaves_the_team_workspace_intact(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.editor)
    guest = as_member(bob, alice)
    assert (await client.get(f"{API}/brands", headers=guest)).status_code == 200
    res = await client.post(f"{API}/me/delete", json={"password": PASSWORD}, headers=bob.headers)
    assert res.status_code == 204
    members = (await client.get(f"{API}/workspace/members", headers=alice.headers)).json()["items"]
    assert [m["user"]["id"] for m in members] == [alice.user_id]
    assert await count(Workspace) == 1


async def test_a_shared_workspace_stays_with_its_other_owner(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.owner)
    res = await client.post(f"{API}/me/delete", json={"password": PASSWORD}, headers=alice.headers)
    assert res.status_code == 204
    async with get_sessionmaker()() as s:
        assert await s.get(Workspace, uuid.UUID(alice.workspace_id)) is not None


async def test_nothing_is_deleted_when_the_queue_is_down(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def down() -> None:
        raise ConnectionError("no redis")

    monkeypatch.setattr(jobs, "get_pool", down)
    res = await client.post(f"{API}/me/delete", json={"password": PASSWORD}, headers=alice.headers)
    assert res.status_code == 503
    assert (await client.get(f"{API}/me", headers=alice.headers)).status_code == 200
