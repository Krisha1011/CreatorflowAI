"""Start, resume and finish a workflow run (called by the ARQ worker).

The LangGraph thread id is the run id, so the Postgres checkpointer lets a run:
- pause at human_approval and resume later when someone clicks Approve, and
- continue from the last finished node if the worker died mid-run.
"""

import asyncio
import logging
import uuid
from datetime import UTC, datetime
from typing import Any

from langchain_core.runnables import RunnableConfig
from langgraph.errors import NodeCancelledError
from langgraph.types import Command

from app.ai.agents.context import RunContext, RunFailed, activate, deactivate
from app.ai.agents.graph import get_graph
from app.ai.agents.state import WorkflowState
from app.ai.llm.provider import LLMError
from app.ai.rag.embeddings import EmbeddingError
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.events import event, get_bus
from app.modules.notifications.service import notify, notify_reviewers
from app.modules.workflows.models import WorkflowRun

log = logging.getLogger(__name__)

RECURSION_LIMIT = 40  # graph supersteps; revisions are bounded well below this


def initial_state(run: WorkflowRun) -> WorkflowState:
    return WorkflowState(
        run_id=str(run.id),
        trace_id=run.trace_id,
        workspace_id=str(run.workspace_id),
        user_id=str(run.created_by) if run.created_by else "",
        brand_id=str(run.brand_id),
        request=run.request,
        intent=run.intent,  # type: ignore[typeddict-item]
        drafts=[],
        errors=[],
        revision_count=0,
        feedback=None,
        feedback_done=False,
        approval_status="none",
        strategy=None,
    )


async def _drafts_ready(s: Any, run_id: uuid.UUID) -> None:
    """A campaign run paused with its drafts: the person who started it checks them and
    sends the campaign for review (reviewers hear about it then)."""
    run = await s.get(WorkflowRun, run_id)
    if run is None:
        return
    cid = (run.request or {}).get("campaign_id")
    if cid:
        from app.modules.campaigns.models import Campaign

        camp = await s.get(Campaign, uuid.UUID(cid))
        name = camp.name if camp else run.title
        notify(
            s,
            workspace_id=run.workspace_id,
            user_ids=[run.created_by],
            kind="drafts_ready",
            message=f"Drafts for campaign “{name}” are ready: "
            "check them and send the campaign for review",
            link=f"/campaigns/{cid}",
        )
    else:
        await notify_reviewers(
            s,
            workspace_id=run.workspace_id,
            message=f"“{run.title}” is waiting for approval",
            link=f"/agents/runs/{run_id}",
        )


async def _update(run_id: uuid.UUID, **fields: Any) -> None:
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, run_id)
        if run:
            for k, v in fields.items():
                setattr(run, k, v)
            await s.commit()


async def run_workflow(run_id: uuid.UUID, resume: dict[str, Any] | None = None) -> str:
    """Run (or resume) the graph until it finishes, fails or pauses. Returns the status."""
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, run_id)
        if run is None or run.status in ("completed", "failed"):
            return run.status if run else "missing"
        if run.status == "awaiting_approval" and resume is None:
            return run.status  # a stray retry; only an approval decision resumes it
        ctx = RunContext(
            run_id=run.id,
            workspace_id=run.workspace_id,
            llm_calls=run.llm_calls,
            tokens=run.total_tokens,
            cost_usd=float(run.cost_usd or 0),
        )
        start = initial_state(run)
        intent = run.intent
        run.status = "running"
        run.started_at = run.started_at or datetime.now(UTC)
        await s.commit()

    token = activate(ctx)
    bus, key = get_bus(), str(run_id)
    cfg: RunnableConfig = {
        "configurable": {"thread_id": key},
        "recursion_limit": RECURSION_LIMIT,
    }
    message: str
    try:
        graph = await get_graph()
        snapshot = await graph.aget_state(cfg)
        if resume is not None:
            inp: Any = Command(resume=resume)
        elif "human_approval" in snapshot.next:
            # Paused for approval: only a reviewer's decision may continue it.
            await _update(run_id, status="awaiting_approval", approval_status="pending")
            return "awaiting_approval"
        elif snapshot.next:
            inp = None  # crashed mid-run: continue from the last checkpoint
            log.info("resuming run from checkpoint", extra={"run_id": key})
        else:
            inp = start
        await graph.ainvoke(inp, cfg)
        snapshot = await graph.aget_state(cfg)
        if snapshot.next:  # paused at an interrupt
            await _update(run_id, status="awaiting_approval", approval_status="pending")
            async with get_sessionmaker()() as s:
                await _drafts_ready(s, run_id)
                await s.commit()
            await bus.publish(
                key,
                event(
                    key,
                    "end",
                    "awaiting_approval",
                    "Drafts ready: check them, then send the campaign for review",
                ),
            )
            return "awaiting_approval"
        values = snapshot.values
        drafts = values.get("drafts") or []
        await _update(
            run_id,
            status="completed",
            finished_at=datetime.now(UTC),
            approval_status=values.get("approval_status", "none"),
        )
        extra: dict[str, Any] = {}
        if drafts and drafts[0].get("content_id"):
            extra["content_id"] = drafts[0]["content_id"]
        done = {
            "single_post": "Draft saved",
            "revise": "Revision saved: check it and send it for review",
        }.get(intent, "Campaign run finished")
        await bus.publish(key, event(key, "end", "done", done, **extra))
        return "completed"
    except NodeCancelledError as exc:
        # The worker is shutting down mid-node. Leave the run "running": its checkpoint
        # is intact and the worker's startup hook resumes it from the last finished node.
        log.warning("run interrupted by shutdown; will resume", extra={"run_id": key})
        raise asyncio.CancelledError() from exc
    except (RunFailed, LLMError, EmbeddingError) as exc:
        message = str(exc)
    except AppError as exc:  # e.g. the brand was deleted while the run was queued
        message = exc.message
    except Exception:
        log.exception("workflow run %s failed", run_id)
        message = "The agents stopped unexpectedly. Try again."
    finally:
        deactivate(token)
    await _update(run_id, status="failed", error=message[:500], finished_at=datetime.now(UTC))
    await bus.publish(key, event(key, "end", "failed", message))
    return "failed"
