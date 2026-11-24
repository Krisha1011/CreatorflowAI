from typing import Any

import pytest
from httpx import AsyncClient

from app.modules.jobs import service
from app.workers.worker import ping_job
from tests.conftest import Account

API = "/api/v1"


class FakePool:
    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...]]] = []

    async def enqueue_job(self, function: str, *args: Any, **_kw: Any) -> None:
        self.calls.append((function, args))


async def test_ping_job_round_trip(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    pool = FakePool()

    async def fake_pool() -> FakePool:
        return pool

    monkeypatch.setattr(service, "get_pool", fake_pool)

    res = await client.post(f"{API}/jobs/ping", headers=alice.headers)
    assert res.status_code == 202
    job = res.json()
    assert job["status"] == "queued"
    assert pool.calls == [("ping_job", (job["id"],))]

    # Run the worker function as ARQ would.
    assert await ping_job({}, job["id"]) == "pong"
    done = (await client.get(f"{API}/jobs/{job['id']}", headers=alice.headers)).json()
    assert done["status"] == "done"
    assert done["result"] == {"pong": True}


async def test_jobs_are_workspace_scoped(
    client: AsyncClient, alice: Account, bob: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fake_pool() -> FakePool:
        return FakePool()

    monkeypatch.setattr(service, "get_pool", fake_pool)
    job = (await client.post(f"{API}/jobs/ping", headers=alice.headers)).json()
    assert (await client.get(f"{API}/jobs/{job['id']}", headers=bob.headers)).status_code == 404


async def test_queue_outage_marks_job_failed(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def broken_pool() -> None:
        raise ConnectionError("redis down")

    monkeypatch.setattr(service, "get_pool", broken_pool)
    res = await client.post(f"{API}/jobs/ping", headers=alice.headers)
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "queue_unavailable"
