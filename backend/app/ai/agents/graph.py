"""The LangGraph workflow: wiring, step recording and the checkpointer.

supervisor -> brand_intelligence -> [content_strategy] -> content_creation
  -> validation --(errors and < 2 revisions)--> content_creation
                \\-> save_drafts --(campaign)--> human_approval (interrupt)
                                                   --(approved)--> calendar
"""

import asyncio
import time
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.errors import GraphInterrupt
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from sqlalchemy import select

from app.ai.agents import nodes
from app.ai.agents.context import RunFailed, current
from app.ai.agents.state import WorkflowState
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.modules.workflows.models import WorkflowRun, WorkflowStep

NODE_TIMEOUT_S = 180  # one node, including LLM retries
# Images take longer: a campaign of carousels can mean dozens of them.
TIMEOUTS = {"creative_asset": 420}

STARTED = {
    "supervisor": "Reading the brief",
    "brand_intelligence": "Retrieving brand context",
    "content_strategy": "Planning the campaign",
    "content_creation": "Drafting",
    "validation": "Checking brand rules and platform limits",
    "save_drafts": "Saving drafts",
    "creative_asset": "Making the images",
    "human_approval": "Waiting for a reviewer to approve",
    "calendar": "Proposing posting slots",
}


def _input_summary(node: str, state: WorkflowState) -> str:
    req = state.get("request", {})
    if node == "supervisor":
        return (req.get("brief") or req.get("objective") or req.get("feedback") or "")[:200]
    if node == "brand_intelligence":
        return f"brand {state.get('brand_id', '')[:8]} · {len(state.get('slots', []))} post(s)"
    if node == "content_strategy":
        return f"objective + {len(state.get('brand_context', {}).get('passages', []))} sources"
    if node == "content_creation":
        n = len(state.get("drafts") or [])
        return f"revision {state.get('revision_count', 0) + 1}" if n else "brief + brand context"
    if node in ("validation", "save_drafts", "human_approval", "creative_asset"):
        return f"{len(state.get('drafts') or [])} draft(s)"
    if node == "calendar":
        return "approved drafts"
    return ""


NodeFn = Callable[[WorkflowState], Awaitable[tuple[dict[str, Any], str]]]


def recorded(name: str, fn: NodeFn) -> Callable[[WorkflowState], Awaitable[dict[str, Any]]]:
    """Wrap a node: workflow_steps row, start/finish events, timeout, token accounting."""

    async def run(state: WorkflowState) -> dict[str, Any]:
        ctx = current()
        ctx.step_tokens_in = ctx.step_tokens_out = 0
        t0 = time.monotonic()
        run_id = uuid.UUID(state["run_id"])
        async with get_sessionmaker()() as s:
            # A node interrupted (approval) or killed mid-way left a "running" row: reuse it.
            step = await s.scalar(
                select(WorkflowStep).where(
                    WorkflowStep.run_id == run_id,
                    WorkflowStep.node == name,
                    WorkflowStep.status == "running",
                )
            )
            if step is None:
                step = WorkflowStep(
                    workspace_id=ctx.workspace_id,
                    run_id=run_id,
                    node=name,
                    status="running",
                    input_summary=_input_summary(name, state),
                    started_at=datetime.now(UTC),
                )
                s.add(step)
                await s.commit()
            step_id = step.id
        await ctx.emit(name, "started", STARTED.get(name, name))

        async def finish(status: str, output: str = "", error: str | None = None) -> None:
            async with get_sessionmaker()() as s:
                st = await s.get(WorkflowStep, step_id)
                run_row = await s.get(WorkflowRun, run_id)
                if st:
                    st.status = status
                    st.output_summary = output[:500]
                    st.error = error[:500] if error else None
                    st.latency_ms = int((time.monotonic() - t0) * 1000)
                    st.tokens_in, st.tokens_out = ctx.step_tokens_in, ctx.step_tokens_out
                    st.finished_at = datetime.now(UTC) if status != "running" else None
                if run_row:
                    run_row.llm_calls = ctx.llm_calls
                    run_row.total_tokens = ctx.tokens
                    run_row.cost_usd = round(ctx.cost_usd, 6)
                await s.commit()

        try:
            limit = TIMEOUTS.get(name, NODE_TIMEOUT_S)
            update, summary = await asyncio.wait_for(fn(state), limit)
        except GraphInterrupt:
            await finish("running", "Waiting for approval")
            await ctx.emit(name, "waiting", "Waiting for a reviewer to approve")
            raise
        except TimeoutError:
            msg = f"This step took longer than {limit} s and was stopped."
            await finish("failed", error=msg)
            await ctx.emit(name, "failed", msg)
            raise RunFailed(msg) from None
        except Exception as exc:
            msg = str(exc) or type(exc).__name__
            await finish("failed", error=msg)
            await ctx.emit(name, "failed", msg)
            raise
        await finish("completed", summary)
        await ctx.emit(name, "completed", summary)
        return update

    return run


def build_graph(checkpointer: BaseCheckpointSaver[Any]) -> CompiledStateGraph[Any, Any, Any, Any]:
    g: StateGraph[Any, Any, Any, Any] = StateGraph(WorkflowState)
    for name, fn in (
        ("supervisor", nodes.supervisor),
        ("brand_intelligence", nodes.brand_intelligence),
        ("content_strategy", nodes.content_strategy),
        ("content_creation", nodes.content_creation),
        ("validation", nodes.validation),
        ("save_drafts", nodes.save_drafts),
        ("creative_asset", nodes.creative_asset),
        ("human_approval", nodes.human_approval),
        ("calendar", nodes.calendar),
    ):
        g.add_node(name, recorded(name, fn))  # type: ignore[call-overload]
    g.add_edge(START, "supervisor")
    g.add_edge("supervisor", "brand_intelligence")
    g.add_conditional_edges(
        "brand_intelligence", nodes.route_after_brand, ["content_strategy", "content_creation"]
    )
    g.add_edge("content_strategy", "content_creation")
    g.add_edge("content_creation", "validation")
    g.add_conditional_edges(
        "validation", nodes.route_after_validation, ["content_creation", "save_drafts"]
    )
    g.add_edge("save_drafts", "creative_asset")
    g.add_conditional_edges("creative_asset", nodes.route_after_images, ["human_approval", END])
    g.add_conditional_edges("human_approval", nodes.route_after_approval, ["calendar", END])
    g.add_edge("calendar", END)
    return g.compile(checkpointer=checkpointer)


# ---------- checkpointer ----------
_saver: BaseCheckpointSaver[Any] | None = None
_graph: CompiledStateGraph[Any, Any, Any, Any] | None = None
_lock = asyncio.Lock()


def set_checkpointer(saver: BaseCheckpointSaver[Any] | None) -> None:
    """Test seam: an InMemorySaver; None = rebuild from settings."""
    global _saver, _graph
    _saver, _graph = saver, None


async def _postgres_saver() -> BaseCheckpointSaver[Any]:
    from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
    from psycopg.rows import dict_row
    from psycopg_pool import AsyncConnectionPool

    dsn = get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")
    pool: AsyncConnectionPool[Any] = AsyncConnectionPool(
        dsn,
        max_size=4,
        open=False,
        kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row},
    )
    await pool.open()
    saver = AsyncPostgresSaver(pool)
    await saver.setup()  # creates/migrates the checkpoint tables (idempotent)
    return saver


async def get_graph() -> CompiledStateGraph[Any, Any, Any, Any]:
    global _saver, _graph
    async with _lock:
        if _graph is None:
            if _saver is None:
                s = get_settings()
                _saver = (
                    await _postgres_saver() if s.checkpointer == "postgres" else InMemorySaver()
                )
            _graph = build_graph(_saver)
    return _graph
