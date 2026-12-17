import re
import secrets
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.modules.auth.models import User
from app.modules.workspaces.models import Role, Workspace, WorkspaceMember
from app.modules.workspaces.schemas import MemberRead, MemberUser, WorkspaceSummary


def slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:120] or "workspace"
    return f"{base}-{secrets.token_hex(3)}"


async def create_workspace(
    session: AsyncSession, *, owner: User, name: str, timezone: str = "Asia/Kolkata"
) -> Workspace:
    ws = Workspace(name=name, slug=slugify(name), timezone=timezone, settings_json={})
    session.add(ws)
    await session.flush()
    session.add(WorkspaceMember(workspace_id=ws.id, user_id=owner.id, role=Role.owner))
    audit(
        session,
        actor_id=owner.id,
        workspace_id=ws.id,
        action="create",
        entity="workspace",
        entity_id=ws.id,
    )
    return ws


async def list_for_user(session: AsyncSession, user_id: uuid.UUID) -> list[WorkspaceSummary]:
    rows = await session.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user_id)
        .order_by(WorkspaceMember.created_at)
    )
    return [
        WorkspaceSummary(id=w.id, name=w.name, slug=w.slug, role=role, timezone=w.timezone)
        for w, role in rows.all()
    ]


async def list_members(session: AsyncSession, workspace_id: uuid.UUID) -> list[MemberRead]:
    rows = await session.execute(
        select(User, WorkspaceMember)
        .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
        .where(WorkspaceMember.workspace_id == workspace_id)
        .order_by(WorkspaceMember.created_at)
    )
    return [
        MemberRead(user=MemberUser.model_validate(u), role=m.role, joined_at=m.created_at)
        for u, m in rows.all()
    ]


async def rename_workspace(
    session: AsyncSession, workspace: Workspace, actor: User, role: Role, name: str
) -> WorkspaceSummary:
    before = workspace.name
    workspace.name = name
    audit(
        session,
        actor_id=actor.id,
        workspace_id=workspace.id,
        action="rename",
        entity="workspace",
        entity_id=workspace.id,
        diff={"name": {"from": before, "to": name}},
    )
    await session.commit()
    await session.refresh(workspace)
    return WorkspaceSummary(
        id=workspace.id,
        name=workspace.name,
        slug=workspace.slug,
        role=role,
        timezone=workspace.timezone,
    )
