import uuid
from typing import Annotated, Any, get_args

from fastapi import APIRouter, Body, Depends, Query
from fastapi.responses import StreamingResponse

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.events import event
from app.core.sse import event_stream
from app.modules.workflows import service
from app.modules.workflows.models import WorkflowRun
from app.modules.workflows.schemas import (
    NO_COST,
    RunCreate,
    RunDetail,
    RunList,
    RunReviewIn,
    RunStatus,
)
from app.modules.workspaces.models import CAN_EDIT, CAN_REVIEW, SEES_COST

router = APIRouter(prefix="/workflows", tags=["workflows"])

Editor = Annotated[
    WorkspaceCtx, Depends(require_role(CAN_EDIT, "Only owners and editors can start agent runs"))
]
Reviewer = Annotated[
    WorkspaceCtx, Depends(require_role(CAN_REVIEW, "Only reviewers and owners can approve runs"))
]


# Competitor runs name the competitors followed: only those who see Competitors see them.
COMPETITOR_INTENTS = frozenset({"competitor_discovery", "competitor_insights"})


def _hidden(ctx: WorkspaceCtx, intent: str) -> bool:
    return intent in COMPETITOR_INTENTS and ctx.role not in CAN_EDIT


async def _visible_run(session: Any, ctx: WorkspaceCtx, run_id: uuid.UUID) -> WorkflowRun:
    run = await service.get_run(session, ctx.workspace_id, run_id)
    if _hidden(ctx, run.intent):
        raise AppError(404, "not_found", "Run not found")
    return run


def _for(ctx: WorkspaceCtx, d: RunDetail) -> RunDetail:
    """Only the owner sees what a run cost."""
    return d if ctx.role in SEES_COST else d.model_copy(update=NO_COST)


@router.post("/runs", response_model=RunDetail, status_code=202)
async def start_run(
    data: Annotated[RunCreate, Body()], session: SessionDep, ctx: Editor
) -> RunDetail:
    """Start the agent graph (single post or campaign). Follow it on /runs/{id}/events."""
    run = await service.create_run(session, ctx.workspace_id, ctx.user.id, data)
    return _for(ctx, await service.detail(session, run))


@router.get("/runs", response_model=RunList)
async def list_runs(
    session: SessionDep,
    ctx: Ctx,
    status: Annotated[str | None, Query(description="Comma-separated statuses")] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> RunList:
    statuses = [s for s in status.split(",") if s] if status else None
    unknown = set(statuses or []) - set(get_args(RunStatus))
    if unknown:
        raise AppError(422, "validation_error", f"Unknown status: {', '.join(sorted(unknown))}")
    items = await service.list_runs(session, ctx.workspace_id, statuses, limit)
    items = [r for r in items if not _hidden(ctx, r.intent)]
    if ctx.role not in SEES_COST:
        items = [r.model_copy(update=NO_COST) for r in items]
    return RunList(items=items)


@router.get("/runs/{run_id}", response_model=RunDetail)
async def get_run(run_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> RunDetail:
    run = await _visible_run(session, ctx, run_id)
    return _for(ctx, await service.detail(session, run))


@router.get("/runs/{run_id}/events")
async def run_events(run_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> StreamingResponse:
    """SSE: `{run_id, node, status, message, ts}` per step; ends with an `end` event."""
    await _visible_run(session, ctx, run_id)
    key = str(run_id)

    async def fallback() -> dict[str, Any] | None:
        async with get_sessionmaker()() as s:
            run = await s.get(WorkflowRun, run_id)
        if not run:
            return None
        ids = (run.result or {}).get("content_ids") or []
        if run.status == "completed":
            extra = {"content_id": ids[0]} if ids else {}
            return event(key, "end", "done", "Run finished", **extra)
        if run.status == "failed":
            return event(key, "end", "failed", run.error or "Failed")
        if run.status == "awaiting_approval":
            return event(key, "end", "awaiting_approval", "Waiting for a reviewer to approve")
        return None

    return event_stream(key, fallback)


@router.post("/runs/{run_id}/schedule", response_model=RunDetail)
async def schedule(run_id: uuid.UUID, session: SessionDep, ctx: Editor) -> RunDetail:
    """Accept the proposed slots: the approved posts become scheduled on the calendar."""
    run = await service.accept_schedule(session, ctx.workspace_id, ctx.user.id, run_id)
    return _for(ctx, await service.detail(session, run))


@router.post("/runs/{run_id}/approve", response_model=RunDetail, status_code=202)
async def approve(
    run_id: uuid.UUID,
    session: SessionDep,
    ctx: Reviewer,
    data: RunReviewIn | None = None,
) -> RunDetail:
    """Approve every draft of a paused campaign run; the graph resumes to scheduling."""
    run = await service.decide(
        session, ctx.workspace_id, ctx.user.id, run_id, "approve", data.comment if data else None
    )
    return _for(ctx, await service.detail(session, run))


@router.post("/runs/{run_id}/request-changes", response_model=RunDetail, status_code=202)
async def request_changes(
    run_id: uuid.UUID,
    session: SessionDep,
    ctx: Reviewer,
    data: RunReviewIn | None = None,
) -> RunDetail:
    """Send the run's drafts back to their authors with a comment; the run ends."""
    run = await service.decide(
        session,
        ctx.workspace_id,
        ctx.user.id,
        run_id,
        "request-changes",
        data.comment if data else None,
    )
    return _for(ctx, await service.detail(session, run))
