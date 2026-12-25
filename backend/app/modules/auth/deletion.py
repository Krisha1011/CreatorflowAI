"""Delete an account and everything it owns (the "Delete account" card in Settings).

The database rows go at once: a workspace takes its brands, posts, reels, documents and
Instagram connection with it (ON DELETE CASCADE). The stored files and the saved agent
runs are cleared by a worker job, which first checks that the workspace is really gone.
"""

import logging
import uuid
from datetime import timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import AuditLog
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.security import verify_password
from app.core.storage import get_store
from app.modules.auth.models import User
from app.modules.brands.models import Brand
from app.modules.jobs import service as jobs
from app.modules.workflows.models import WorkflowRun
from app.modules.workspaces.models import Role, Workspace, WorkspaceInvitation, WorkspaceMember

log = logging.getLogger(__name__)

# Once right after the delete, and again later for a render that was still running.
CLEAN_AFTER = (timedelta(seconds=10), timedelta(hours=2))


async def _solely_owned(session: AsyncSession, user_id: uuid.UUID) -> list[uuid.UUID]:
    """Workspaces this person owns with no other owner."""
    owned = select(WorkspaceMember.workspace_id).where(
        WorkspaceMember.user_id == user_id, WorkspaceMember.role == Role.owner
    )
    rows = await session.scalars(
        select(WorkspaceMember.workspace_id)
        .where(WorkspaceMember.workspace_id.in_(owned), WorkspaceMember.role == Role.owner)
        .group_by(WorkspaceMember.workspace_id)
        .having(func.count() == 1)
    )
    return list(rows)


async def delete_account(session: AsyncSession, user: User, password: str) -> None:
    if not verify_password(password, user.password_hash):
        raise AppError(400, "wrong_password", "Your password isn't right", {"field": "password"})
    user_id, email = user.id, user.email
    owned = await _solely_owned(session, user_id)
    cleanups: list[tuple[str, list[str], list[str]]] = []
    for ws in owned:
        brands = await session.scalars(select(Brand.id).where(Brand.workspace_id == ws))
        runs = await session.scalars(select(WorkflowRun.id).where(WorkflowRun.workspace_id == ws))
        cleanups.append((str(ws), [str(b) for b in brands], [str(r) for r in runs]))

    # A team they only belonged to keeps its history, without their name on it (SET NULL).
    await session.execute(
        delete(AuditLog).where(AuditLog.actor_id == user_id, AuditLog.workspace_id.is_(None))
    )
    await session.execute(
        delete(WorkspaceInvitation).where(func.lower(WorkspaceInvitation.email) == email.lower())
    )
    await session.execute(delete(Workspace).where(Workspace.id.in_(owned)))
    await session.execute(delete(User).where(User.id == user_id))
    # Queue the clean-up before saving: if the queue is down nothing is deleted, so files
    # are never left behind. The job itself refuses to touch a workspace that still exists.
    try:
        if cleanups:
            pool = await jobs.get_pool()
            for args in cleanups:
                for wait in CLEAN_AFTER:
                    await pool.enqueue_job("clean_workspace_job", *args, _defer_by=wait)
    except Exception as exc:
        await session.rollback()
        raise AppError(
            503, "queue_unavailable", "Your account couldn't be deleted just now. Try again soon."
        ) from exc
    await session.commit()


def prefixes(workspace_id: str, brand_ids: list[str]) -> list[str]:
    """Every folder in file storage that belongs to a workspace."""
    by_workspace = ("content", "ideas", "reels", "brands", "workspaces")
    by_brand = ("competitors", "competitor-pictures")
    return [f"{p}/{workspace_id}/" for p in by_workspace] + [
        f"{p}/{b}/" for b in brand_ids for p in by_brand
    ]


async def clean_workspace(workspace_id: str, brand_ids: list[str], run_ids: list[str]) -> int:
    """Delete a removed workspace's files and saved agent runs. Returns the files deleted."""
    async with get_sessionmaker()() as s:
        if await s.get(Workspace, uuid.UUID(workspace_id)):
            log.warning("workspace %s still exists; its files are kept", workspace_id)
            return 0
    from app.ai.agents import graph

    await graph.get_graph()  # opens the checkpoint store
    for run_id in run_ids:
        await graph.forget(uuid.UUID(run_id))
    store = get_store()
    deleted = 0
    for prefix in prefixes(workspace_id, brand_ids):
        for key, _ in await store.listing(prefix):
            await store.delete(key)
            deleted += 1
    return deleted
