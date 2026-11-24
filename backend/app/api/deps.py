"""Request dependencies: current user, workspace context, role checks."""

import uuid
from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import Depends, Header
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import AppError
from app.core.security import decode_access_token
from app.modules.auth.models import User
from app.modules.workspaces.models import Role, Workspace, WorkspaceMember

SessionDep = Annotated[AsyncSession, Depends(get_session)]

_bearer = HTTPBearer(auto_error=False)


async def get_current_user(
    session: SessionDep,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    user_id = decode_access_token(creds.credentials) if creds else None
    user = await session.get(User, user_id) if user_id else None
    if not user or not user.is_active:
        raise AppError(401, "unauthorized", "Not authenticated")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


@dataclass(frozen=True)
class WorkspaceCtx:
    """The caller and the workspace every query in this request is scoped to."""

    user: User
    workspace: Workspace
    role: Role

    @property
    def workspace_id(self) -> uuid.UUID:
        return self.workspace.id


async def get_workspace_ctx(
    session: SessionDep,
    user: CurrentUser,
    x_workspace_id: Annotated[str | None, Header()] = None,
) -> WorkspaceCtx:
    """Resolve X-Workspace-ID (or the user's first workspace).

    A workspace the caller doesn't belong to is a 404, never a 403 (ADR 0002).
    """
    stmt = (
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user.id)
    )
    if x_workspace_id:
        try:
            ws_id = uuid.UUID(x_workspace_id)
        except ValueError:
            raise AppError(404, "not_found", "Workspace not found") from None
        stmt = stmt.where(Workspace.id == ws_id)
    else:
        stmt = stmt.order_by(WorkspaceMember.created_at).limit(1)
    row = (await session.execute(stmt)).first()
    if not row:
        raise AppError(404, "not_found", "Workspace not found")
    return WorkspaceCtx(user=user, workspace=row[0], role=row[1])


Ctx = Annotated[WorkspaceCtx, Depends(get_workspace_ctx)]


def require_role(
    allowed: frozenset[Role], message: str = "Your role can't do this"
) -> Callable[[WorkspaceCtx], Coroutine[Any, Any, WorkspaceCtx]]:
    """Dependency factory: 403 unless the caller's role is in `allowed`."""

    async def check(ctx: Ctx) -> WorkspaceCtx:
        if ctx.role not in allowed:
            raise AppError(403, "forbidden", message)
        return ctx

    return check
