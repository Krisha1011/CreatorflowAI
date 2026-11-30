"""In-app notifications. Services call `notify_*` inside their own transaction."""

import uuid
from collections.abc import Iterable
from datetime import UTC, datetime

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import Notification
from app.modules.workspaces.models import CAN_REVIEW, Role, WorkspaceMember


async def member_ids(
    session: AsyncSession, workspace_id: uuid.UUID, roles: Iterable[Role]
) -> list[uuid.UUID]:
    rows = await session.scalars(
        select(WorkspaceMember.user_id).where(
            WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role.in_(list(roles))
        )
    )
    return list(rows.all())


def notify(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_ids: Iterable[uuid.UUID | None],
    kind: str,
    message: str,
    link: str | None = None,
    skip: uuid.UUID | None = None,
) -> None:
    """Queue one notification per person (deduplicated; `skip` = the person who acted)."""
    for uid in dict.fromkeys(u for u in user_ids if u and u != skip):
        session.add(
            Notification(
                workspace_id=workspace_id,
                user_id=uid,
                kind=kind,
                message=message[:500],
                link=link,
            )
        )


async def notify_reviewers(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    message: str,
    link: str,
    skip: uuid.UUID | None = None,
) -> None:
    notify(
        session,
        workspace_id=workspace_id,
        user_ids=await member_ids(session, workspace_id, CAN_REVIEW),
        kind="review_needed",
        message=message,
        link=link,
        skip=skip,
    )


async def list_for(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, limit: int = 30
) -> tuple[list[Notification], int]:
    mine = (Notification.workspace_id == workspace_id, Notification.user_id == user_id)
    items = (
        await session.scalars(
            select(Notification).where(*mine).order_by(Notification.created_at.desc()).limit(limit)
        )
    ).all()
    unread = await session.scalar(
        select(func.count()).select_from(Notification).where(*mine, Notification.read_at.is_(None))
    )
    return list(items), int(unread or 0)


async def mark_all_read(session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID) -> None:
    await session.execute(
        update(Notification)
        .where(
            Notification.workspace_id == workspace_id,
            Notification.user_id == user_id,
            Notification.read_at.is_(None),
        )
        .values(read_at=datetime.now(UTC))
    )
    await session.commit()
