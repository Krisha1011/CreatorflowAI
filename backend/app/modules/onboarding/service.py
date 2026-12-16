"""Onboarding: one session per workspace, driven by the onboarding agent run.

The wizard starts a run, then answers whatever the run paused on (follow-up questions,
the draft). Each answer resumes the run in the worker.
"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.logging import request_id_ctx
from app.modules.brands.models import Brand
from app.modules.integrations import crypto, instagram
from app.modules.integrations.models import SocialAccount
from app.modules.integrations.service import check_if_stale, flag_if_refused, get_account
from app.modules.jobs import service as jobs
from app.modules.onboarding.models import OnboardingSession
from app.modules.onboarding.schemas import (
    AnswersIn,
    ConfirmIn,
    DraftProfile,
    Dropped,
    InstagramInfo,
    OnboardingAnswers,
    OnboardingRead,
    Photo,
    Question,
)
from app.modules.workflows.models import WorkflowRun

ENOUGH_POSTS = 5  # the agent's rule too (ai/agents/onboarding.py)

WAITING_STATUS = {"questions": "needs_input", "draft": "draft_ready"}
ACTIVE = ("running", "needs_input", "draft_ready")


async def get_row(session: AsyncSession, workspace_id: uuid.UUID) -> OnboardingSession | None:
    row: OnboardingSession | None = await session.scalar(
        select(OnboardingSession).where(OnboardingSession.workspace_id == workspace_id)
    )
    return row


async def _first_brand(session: AsyncSession, workspace_id: uuid.UUID) -> Brand:
    brand = await session.scalar(
        select(Brand)
        .where(Brand.workspace_id == workspace_id, Brand.deleted_at.is_(None))
        .order_by(Brand.created_at)
        .limit(1)
    )
    if not brand:
        raise AppError(409, "no_brand", "This workspace has no brand to set up")
    return brand


async def begin(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, brand_id: uuid.UUID
) -> None:
    """At signup: the new owner has onboarding to do (Home offers to resume it)."""
    if await get_row(session, workspace_id) is None:
        session.add(
            OnboardingSession(
                workspace_id=workspace_id, brand_id=brand_id, user_id=user_id, status="answering"
            )
        )


async def _post_count(session: AsyncSession, acc: SocialAccount) -> None:
    """An account connected before post counts were kept: ask Instagram once."""
    token = crypto.decrypt(acc.token_enc)
    if not token:
        return
    try:
        n = await instagram.media_count(acc.external_id, token)
    except instagram.GraphError as exc:
        await flag_if_refused(session, acc.workspace_id, exc)
        return  # the wizard asks the questions, as when the count isn't known
    if n is not None:
        acc.media_count = n
        await session.commit()


async def read(session: AsyncSession, workspace_id: uuid.UUID) -> OnboardingRead:
    row = await get_row(session, workspace_id)
    acc = await get_account(session, workspace_id, "instagram")
    fresh = not (row and row.status in ACTIVE)
    if acc and fresh and instagram.configured():
        # Before the wizard leans on Instagram, make sure the saved login still works.
        acc = await check_if_stale(session, acc)
    broken = bool(acc and acc.problem)
    if acc and not broken and acc.media_count is None and fresh:
        await _post_count(session, acc)
    ig = InstagramInfo(
        available=instagram.configured(),
        username=acc.username if acc else None,
        # A broken login can't be read, so its posts don't count until it's reconnected.
        posts=acc.media_count if acc and not broken else None,
        enough_posts=ENOUGH_POSTS,
        needs_reconnect=broken,
    )
    if row is None:
        brand = await _first_brand(session, workspace_id)
        return OnboardingRead(
            status="not_started",
            run_id=None,
            brand_id=brand.id,
            answers=OnboardingAnswers(),
            instagram=ig,
            questions=[],
            draft=None,
            evidence={},
            dropped=[],
            products=[],
            error=None,
        )
    p: dict[str, Any] = row.pending or {}
    kind = p.get("kind")
    return OnboardingRead(
        # Sample posts came after the profile was saved (setup no longer writes them).
        status="done" if row.status == "samples" else row.status,
        run_id=row.run_id,
        brand_id=row.brand_id,
        answers=OnboardingAnswers.model_validate(row.answers or {}),
        instagram=ig,
        questions=[Question.model_validate(q) for q in p.get("questions") or []]
        if kind == "questions"
        else [],
        draft=DraftProfile.model_validate(p["draft"]) if kind == "draft" else None,
        evidence=p.get("evidence") or {} if kind == "draft" else {},
        dropped=[Dropped.model_validate(d) for d in p.get("dropped") or []]
        if kind == "draft"
        else [],
        products=[Photo.model_validate(x) for x in p.get("products") or []]
        if kind == "draft"
        else [],
        error=row.error,
    )


async def _enqueue(run_id: uuid.UUID, job_id: str, **kw: Any) -> None:
    pool = await jobs.get_pool()
    try:
        await pool.enqueue_job("run_workflow_job", str(run_id), _job_id=job_id, **kw)
    except Exception as exc:
        raise AppError(503, "queue_unavailable", "Background queue is unavailable") from exc


async def start(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, answers: OnboardingAnswers
) -> OnboardingSession:
    row = await get_row(session, workspace_id)
    if row and row.status in ACTIVE:
        raise AppError(409, "already_running", "Onboarding is already under way")
    if row is None:
        brand = await _first_brand(session, workspace_id)
        row = OnboardingSession(workspace_id=workspace_id, brand_id=brand.id, user_id=user_id)
        session.add(row)
    run = WorkflowRun(
        workspace_id=workspace_id,
        brand_id=row.brand_id,
        created_by=user_id,
        intent="onboarding",
        title="Onboarding: set up the brand",
        request={"answers": answers.model_dump()},
        trace_id=request_id_ctx.get() or uuid.uuid4().hex,
    )
    session.add(run)
    await session.flush()
    row.run_id, row.user_id, row.status = run.id, user_id, "running"
    row.answers, row.pending, row.error, row.finished_at = answers.model_dump(), {}, None, None
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="start",
        entity="onboarding",
        entity_id=run.id,
        diff={"instagram": bool(await get_account(session, workspace_id, "instagram"))},
    )
    await session.commit()
    await _enqueue(run.id, f"run:{run.id}")
    return row


async def _resume(
    session: AsyncSession, workspace_id: uuid.UUID, expect: str, decision: dict[str, Any]
) -> OnboardingSession:
    row = await get_row(session, workspace_id)
    if not row or row.status != expect or not row.run_id:
        raise AppError(409, "not_waiting", "Onboarding isn't waiting for this")
    row.status, row.pending = "running", {}
    await session.commit()
    await _enqueue(row.run_id, f"run:{row.run_id}:{uuid.uuid4().hex[:8]}", resume=decision)
    return row


async def answer(
    session: AsyncSession, workspace_id: uuid.UUID, data: AnswersIn
) -> OnboardingSession:
    return await _resume(
        session,
        workspace_id,
        "needs_input",
        {"answers": data.answers, "products": [p.model_dump() for p in data.products]},
    )


async def confirm(
    session: AsyncSession, workspace_id: uuid.UUID, data: ConfirmIn
) -> OnboardingSession:
    return await _resume(
        session,
        workspace_id,
        "draft_ready",
        {
            "action": "confirm",
            "draft": data.draft.model_dump(),
            "products": [p.model_dump() for p in data.products],
        },
    )


async def skip(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID
) -> OnboardingSession:
    """The owner sets the brand up by hand instead. A paused run is closed."""
    row = await get_row(session, workspace_id)
    if row is None:
        brand = await _first_brand(session, workspace_id)
        row = OnboardingSession(workspace_id=workspace_id, brand_id=brand.id, user_id=user_id)
        session.add(row)
    if row.run_id and row.status in ("needs_input", "draft_ready"):
        run = await session.get(WorkflowRun, row.run_id)
        if run and run.status == "awaiting_input":
            run.status, run.error = "failed", "Onboarding was skipped"
            run.finished_at = datetime.now(UTC)
    if row.status == "running":
        raise AppError(409, "already_running", "Wait a moment: the agent is still working")
    row.status = "skipped"
    row.pending, row.finished_at = {}, datetime.now(UTC)
    await session.commit()
    return row


# ---------------- called by the runner ----------------
async def _by_run(session: AsyncSession, run_id: uuid.UUID) -> OnboardingSession | None:
    row: OnboardingSession | None = await session.scalar(
        select(OnboardingSession).where(OnboardingSession.run_id == run_id)
    )
    return row


async def paused(run_id: uuid.UUID, payload: dict[str, Any]) -> None:
    async with get_sessionmaker()() as s:
        row = await _by_run(s, run_id)
        if row:
            row.status = WAITING_STATUS.get(str(payload.get("kind")), "needs_input")
            row.pending = payload
            await s.commit()


async def finished(run_id: uuid.UUID) -> None:
    async with get_sessionmaker()() as s:
        row = await _by_run(s, run_id)
        if row and row.status != "skipped":
            row.status, row.pending, row.finished_at = "done", {}, datetime.now(UTC)
            await s.commit()
            await _find_competitors(s, row)


async def _find_competitors(s: AsyncSession, row: OnboardingSession) -> None:
    """With the profile saved, look for competitors in the background (Instagram is
    needed to check accounts). The Home card shows them when they're ready."""
    from app.modules.competitors import service as competitors

    if await get_account(s, row.workspace_id, "instagram") is None:
        return
    await competitors.start_discovery(
        s, workspace_id=row.workspace_id, brand_id=row.brand_id, user_id=row.user_id
    )


async def failed(run_id: uuid.UUID, message: str) -> None:
    async with get_sessionmaker()() as s:
        row = await _by_run(s, run_id)
        if row and row.status not in ("skipped", "done"):
            row.status, row.pending, row.error = "failed", {}, message[:500]
            await s.commit()
