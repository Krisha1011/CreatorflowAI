"""Test setup: a real Postgres test database, migrated with Alembic once per run.

Requires Postgres (docker compose up postgres). Override with TEST_DATABASE_URL.
"""

import asyncio
import os
import subprocess
import sys
from collections.abc import AsyncIterator, Iterator
from pathlib import Path
from typing import Any

import pytest

TEST_DB_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+asyncpg://creatorflow:creatorflow@localhost:55432/creatorflow_test",
)
# Must be set before any app module reads settings.
os.environ.update(
    APP_ENV="test",
    DATABASE_URL=TEST_DB_URL,
    RATE_LIMIT_BACKEND="memory",
    EMBEDDING_PROVIDER="fake",
    LLM_PROVIDER="fake",
    CHECKPOINTER="memory",
    PUBLISH_MODE="simulated",
    GEMINI_API_KEY="",
    JWT_SECRET="test-secret-at-least-32-bytes-long-xx",
)

import asyncpg  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core.db import Base, get_sessionmaker  # noqa: E402
from app.core.ratelimit import MemoryLimiter, get_limiter  # noqa: E402
from app.main import create_app  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _plain_dsn(url: str) -> str:
    return url.replace("postgresql+asyncpg://", "postgresql://")


async def _recreate_database() -> None:
    dsn = _plain_dsn(TEST_DB_URL)
    base, dbname = dsn.rsplit("/", 1)
    admin = await asyncpg.connect(f"{base}/postgres")
    try:
        await admin.execute(f'DROP DATABASE IF EXISTS "{dbname}" WITH (FORCE)')
        await admin.execute(f'CREATE DATABASE "{dbname}"')
    finally:
        await admin.close()


@pytest.fixture(scope="session")
def migrated_db() -> Iterator[None]:
    """Fresh database + `alembic upgrade head` (so migrations are tested too)."""
    try:
        asyncio.run(_recreate_database())
    except (OSError, asyncpg.PostgresError) as exc:
        pytest.fail(f"Postgres not reachable for tests ({exc}). Run: docker compose up postgres")
    subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=BACKEND_DIR,
        env={**os.environ},
        check=True,
    )
    yield


@pytest.fixture
async def db(migrated_db: None) -> AsyncIterator[None]:
    """Empty every table before each test."""
    tables = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    async with get_sessionmaker()() as session:
        await session.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
        await session.commit()
    limiter = get_limiter()
    if isinstance(limiter, MemoryLimiter):
        limiter.reset()
    yield


class FakePool:
    """Stands in for the ARQ/Redis queue; records what was enqueued."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []

    async def enqueue_job(self, function: str, *args: Any, **kw: Any) -> None:
        self.calls.append((function, args, kw))


@pytest.fixture(autouse=True)
def fakes(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakePool]:
    """No network in tests: memory object store, offline embedder, fake queue."""
    from langgraph.checkpoint.memory import InMemorySaver

    from app.ai.agents.graph import set_checkpointer
    from app.ai.images.provider import FakeImageModel, set_image_model
    from app.ai.llm.provider import FakeLLM, set_llm
    from app.ai.rag.embeddings import HashEmbedder, set_embedder
    from app.ai.tts import FakeTTS, set_tts
    from app.core.email import MemoryMailer, set_mailer
    from app.core.events import MemoryEventBus, set_bus
    from app.core.storage import MemoryStore, set_store
    from app.modules.jobs import service as jobs_service

    pool = FakePool()

    async def get_pool() -> FakePool:
        return pool

    monkeypatch.setattr(jobs_service, "get_pool", get_pool)
    set_store(MemoryStore())
    set_embedder(HashEmbedder(768))
    set_llm(FakeLLM())
    set_image_model(FakeImageModel())
    set_tts(FakeTTS())
    set_bus(MemoryEventBus())
    set_mailer(MemoryMailer())
    set_checkpointer(InMemorySaver())
    yield pool
    set_checkpointer(None)
    set_mailer(None)
    set_store(None)
    set_embedder(None)
    set_llm(None)
    set_image_model(None)
    set_tts(None)
    set_bus(None)


@pytest.fixture
async def client(db: None) -> AsyncIterator[AsyncClient]:
    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as c:
        yield c


# ---------- helpers ----------
class Account:
    """A signed-up user with auth headers for their own workspace."""

    def __init__(self, data: dict[str, Any], workspace_id: str, brand_id: str) -> None:
        self.data = data
        self.access = data["access_token"]
        self.refresh = data["refresh_token"]
        self.user_id = data["user"]["id"]
        self.workspace_id = workspace_id
        self.brand_id = brand_id

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.access}", "X-Workspace-ID": self.workspace_id}


async def make_account(
    client: AsyncClient, email: str = "a@example.com", workspace: str = "Studio A"
) -> Account:
    res = await client.post(
        "/api/v1/auth/signup",
        json={
            "name": "Test User",
            "email": email,
            "password": "Password123!",
            "workspace_name": workspace,
        },
    )
    assert res.status_code == 201, res.text
    data = res.json()
    auth = {"Authorization": f"Bearer {data['access_token']}"}
    me = (await client.get("/api/v1/me", headers=auth)).json()
    ws_id = me["workspaces"][0]["id"]
    brands = (await client.get("/api/v1/brands", headers={**auth, "X-Workspace-ID": ws_id})).json()
    return Account(data, ws_id, brands["items"][0]["id"])


@pytest.fixture
async def alice(client: AsyncClient) -> Account:
    return await make_account(client, "alice@example.com", "Alice Studio")


@pytest.fixture
async def bob(client: AsyncClient) -> Account:
    return await make_account(client, "bob@example.com", "Bob Agency")
