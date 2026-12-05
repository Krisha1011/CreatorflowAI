"""The LangGraph workflow: wiring, step recording and the checkpointer.

supervisor -> brand_intelligence -> [content_strategy] -> content_creation
  -> validation --(errors and < 2 revisions)--> content_creation
                \\-> save_drafts --(campaign)--> human_approval (interrupt)
                                                   --(approved)--> calendar
"""

import asyncio
import itertools
import logging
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

from app.ai.agents import brand_update, competitors, insights, nodes, onboarding
from app.ai.agents.context import RunFailed, current
from app.ai.agents.state import (
    BrandUpdateState,
    CompetitorState,
    InsightState,
    OnboardingState,
    WorkflowState,
)
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.modules.workflows.models import WorkflowRun, WorkflowStep

log = logging.getLogger(__name__)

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
    # onboarding
    "collect_answers": "Reading your answers",
    "read_instagram": "Reading your Instagram bio and recent posts",
    "read_website": "Reading your website",
    "look_at_photos": "Looking at your photos",
    "assess_gaps": "Checking what's still missing",
    "draft_profile": "Drafting your brand profile",
    "check_draft": "Checking every field against your posts",
    "human_confirm": "Waiting for you to check the profile",
    "sample_posts": "Writing sample posts",
    "sample_feedback": "Waiting for your thoughts on the samples",
    "adjust_profile": "Adjusting the voice",
    "brand_update": "Comparing the new material with your brand",
    # competitor discovery
    "load_profile": "Reading your brand and Instagram",
    "find_candidates": "Searching for brands like yours",
    "read_websites": "Reading their websites",
    "verify_accounts": "Checking each account with Instagram",
    "pick_official": "Picking each brand's official account",
    "score_and_save": "Scoring and saving the closest competitors",
    # competitor insights
    "load_insights": "Getting the competitors you follow",
    "read_posts": "Reading their last 25 posts and yours",
    "measure_posts": "Counting formats, rhythm and engagement",
    "describe_posts": "Reading captions and looking at their best posts",
    "find_moves": "Looking up their signings, launches and campaigns",
    "suggest_ideas": "Finding gaps and post ideas for your brand",
    "write_drafts": "Writing ready-made posts for the best ideas",
    "save_insights": "Saving the insights and ideas",
}

# What a paused step is waiting for (shown in the Activity log and the live steps).
WAITING = {
    "assess_gaps": "Waiting for your answers",
    "human_confirm": "Waiting for you to check the profile",
    "sample_feedback": "Waiting for your thoughts on the samples",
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


NodeFn = Callable[[Any], Awaitable[tuple[dict[str, Any], str]]]


def recorded(name: str, fn: NodeFn) -> Callable[[Any], Awaitable[dict[str, Any]]]:
    """Wrap a node: workflow_steps row, start/finish events, timeout, token accounting."""

    async def run(state: Any) -> dict[str, Any]:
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
            waiting = WAITING.get(name, "Waiting for a reviewer to approve")
            await finish("running", WAITING.get(name, "Waiting for approval"))
            await ctx.emit(name, "waiting", waiting)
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


def build_onboarding_graph(
    checkpointer: BaseCheckpointSaver[Any],
) -> CompiledStateGraph[Any, Any, Any, Any]:
    """The onboarding agent (see ai/agents/onboarding.py for the flow)."""
    o = onboarding
    g: StateGraph[Any, Any, Any, Any] = StateGraph(OnboardingState)
    for name, fn in (
        ("collect_answers", o.collect_answers),
        ("read_instagram", o.read_instagram),
        ("read_website", o.read_website),
        ("look_at_photos", o.look_at_photos),
        ("assess_gaps", o.assess_gaps),
        ("draft_profile", o.draft_profile),
        ("check_draft", o.check_draft),
        ("human_confirm", o.human_confirm),
        ("sample_posts", o.sample_posts),
        ("sample_feedback", o.sample_feedback),
        ("adjust_profile", o.adjust_profile),
    ):
        g.add_node(name, recorded(name, fn))  # type: ignore[call-overload]
    g.add_edge(START, "collect_answers")
    g.add_conditional_edges(
        "collect_answers", o.route_after_answers, ["read_instagram", "read_website", "assess_gaps"]
    )
    g.add_conditional_edges(
        "read_instagram",
        o.route_after_instagram,
        ["read_website", "look_at_photos", "assess_gaps"],
    )
    g.add_conditional_edges(
        "read_website", o.route_after_website, ["look_at_photos", "assess_gaps"]
    )
    g.add_edge("look_at_photos", "assess_gaps")
    g.add_edge("assess_gaps", "draft_profile")
    g.add_edge("draft_profile", "check_draft")
    g.add_edge("check_draft", "human_confirm")
    g.add_edge("human_confirm", "sample_posts")
    g.add_edge("sample_posts", "sample_feedback")
    g.add_conditional_edges("sample_feedback", o.route_after_feedback, ["adjust_profile", END])
    g.add_edge("adjust_profile", "sample_posts")
    return g.compile(checkpointer=checkpointer)


def build_brand_update_graph(
    checkpointer: BaseCheckpointSaver[Any],
) -> CompiledStateGraph[Any, Any, Any, Any]:
    """One step, but a graph so it is recorded and shows in the Activity log."""
    g: StateGraph[Any, Any, Any, Any] = StateGraph(BrandUpdateState)
    g.add_node("brand_update", recorded("brand_update", brand_update.brand_update))  # type: ignore[call-overload]
    g.add_edge(START, "brand_update")
    g.add_edge("brand_update", END)
    return g.compile(checkpointer=checkpointer)


def build_competitor_graph(
    checkpointer: BaseCheckpointSaver[Any],
) -> CompiledStateGraph[Any, Any, Any, Any]:
    """Competitor discovery (see ai/agents/competitors.py)."""
    c = competitors
    g: StateGraph[Any, Any, Any, Any] = StateGraph(CompetitorState)
    steps = (
        ("load_profile", c.load_profile),
        ("find_candidates", c.find_candidates),
        ("read_websites", c.read_websites),
        ("verify_accounts", c.verify_accounts),
        ("pick_official", c.pick_official),
        ("score_and_save", c.score_and_save),
    )
    for name, fn in steps:
        g.add_node(name, recorded(name, fn))  # type: ignore[call-overload]
    g.add_edge(START, steps[0][0])
    for (a, _), (b, _) in itertools.pairwise(steps):
        g.add_edge(a, b)
    g.add_edge(steps[-1][0], END)
    return g.compile(checkpointer=checkpointer)


def build_insight_graph(
    checkpointer: BaseCheckpointSaver[Any],
) -> CompiledStateGraph[Any, Any, Any, Any]:
    """Competitor insights (see ai/agents/insights.py)."""
    i = insights
    g: StateGraph[Any, Any, Any, Any] = StateGraph(InsightState)
    steps = (
        ("load_insights", i.load_insights),
        ("read_posts", i.read_posts),
        ("measure_posts", i.measure_posts),
        ("describe_posts", i.describe_posts),
        ("find_moves", i.find_moves),
        ("suggest_ideas", i.suggest_ideas),
        ("write_drafts", i.write_drafts),
        ("save_insights", i.save_insights),
    )
    for name, fn in steps:
        g.add_node(name, recorded(name, fn))  # type: ignore[call-overload]
    g.add_edge(START, steps[0][0])
    for (a, _), (b, _) in itertools.pairwise(steps):
        g.add_edge(a, b)
    g.add_edge(steps[-1][0], END)
    return g.compile(checkpointer=checkpointer)


BUILDERS = {
    "content": build_graph,
    "onboarding": build_onboarding_graph,
    "brand_update": build_brand_update_graph,
    "competitor_discovery": build_competitor_graph,
    "competitor_insights": build_insight_graph,
}


def graph_kind(intent: str) -> str:
    return intent if intent in BUILDERS else "content"


# ---------- checkpointer ----------
_saver: BaseCheckpointSaver[Any] | None = None
_graphs: dict[str, CompiledStateGraph[Any, Any, Any, Any]] = {}
_lock = asyncio.Lock()


def set_checkpointer(saver: BaseCheckpointSaver[Any] | None) -> None:
    """Test seam: an InMemorySaver; None = rebuild from settings."""
    global _saver
    _saver = saver
    _graphs.clear()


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


async def get_graph(kind: str = "content") -> CompiledStateGraph[Any, Any, Any, Any]:
    """The compiled graph for a kind of run; all kinds share one checkpointer."""
    global _saver
    async with _lock:
        if kind not in _graphs:
            if _saver is None:
                s = get_settings()
                _saver = (
                    await _postgres_saver() if s.checkpointer == "postgres" else InMemorySaver()
                )
            _graphs[kind] = BUILDERS[kind](_saver)
    return _graphs[kind]


async def forget(run_id: uuid.UUID) -> None:
    """Delete a finished run's checkpoints (onboarding: don't keep the feed it read)."""
    if _saver is None:
        return
    try:
        await _saver.adelete_thread(str(run_id))
    except Exception:  # best effort; the run itself is already finished
        log.warning("couldn't delete the checkpoints of run %s", run_id)
