import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.api.deps import Ctx, CurrentUser, SessionDep, WorkspaceCtx, require_role
from app.core.ratelimit import auth_rate_limit
from app.modules.auth.models import User
from app.modules.workspaces import invitations, service
from app.modules.workspaces.models import OWNER_ONLY
from app.modules.workspaces.schemas import (
    InvitationCreate,
    InvitationIssued,
    InvitationList,
    InvitationPreview,
    MemberList,
    MemberRead,
    MemberUpdate,
    MemberUser,
    WorkspaceSummary,
    WorkspaceUpdate,
)

router = APIRouter(tags=["workspaces"])

Owner = Annotated[
    WorkspaceCtx, Depends(require_role(OWNER_ONLY, "Only workspace owners can manage the team"))
]
OwnerSettings = Annotated[
    WorkspaceCtx,
    Depends(require_role(OWNER_ONLY, "Only workspace owners can change workspace settings")),
]
limited = [Depends(auth_rate_limit)]


@router.get("/workspaces", response_model=list[WorkspaceSummary])
async def my_workspaces(session: SessionDep, user: CurrentUser) -> list[WorkspaceSummary]:
    return await service.list_for_user(session, user.id)


@router.patch("/workspace", response_model=WorkspaceSummary)
async def rename_workspace(
    data: WorkspaceUpdate, session: SessionDep, ctx: OwnerSettings
) -> WorkspaceSummary:
    """Rename the current workspace (owner only)."""
    return await service.rename_workspace(session, ctx.workspace, ctx.user, ctx.role, data.name)


# ---------- members ----------
@router.get("/workspace/members", response_model=MemberList)
async def members(session: SessionDep, ctx: Ctx) -> MemberList:
    return MemberList(items=await service.list_members(session, ctx.workspace_id))


@router.patch("/workspace/members/{user_id}", response_model=MemberRead)
async def change_member_role(
    user_id: uuid.UUID, data: MemberUpdate, session: SessionDep, ctx: Owner
) -> MemberRead:
    m = await invitations.change_role(session, ctx.workspace_id, ctx.user, user_id, data.role)
    user = await session.get(User, m.user_id)
    return MemberRead(user=MemberUser.model_validate(user), role=m.role, joined_at=m.created_at)


@router.delete("/workspace/members/{user_id}", status_code=204)
async def remove_member(user_id: uuid.UUID, session: SessionDep, ctx: Ctx) -> Response:
    """Owners remove members; anyone can remove themselves (leave the workspace)."""
    await invitations.remove_member(session, ctx.workspace_id, ctx.user, ctx.role, user_id)
    return Response(status_code=204)


# ---------- invitations (owner) ----------
@router.get("/workspace/invitations", response_model=InvitationList)
async def list_invitations(session: SessionDep, ctx: Owner) -> InvitationList:
    return InvitationList(items=await invitations.list_invitations(session, ctx.workspace_id))


@router.post("/workspace/invitations", response_model=InvitationIssued, status_code=201)
async def invite(data: InvitationCreate, session: SessionDep, ctx: Owner) -> InvitationIssued:
    """Email an invite link (and return it once so the owner can copy it)."""
    return await invitations.create_invitation(session, ctx.workspace, ctx.user, data)


@router.post("/workspace/invitations/{invitation_id}/resend", response_model=InvitationIssued)
async def resend(invitation_id: uuid.UUID, session: SessionDep, ctx: Owner) -> InvitationIssued:
    """New link + new 7-day expiry; the old link stops working."""
    return await invitations.resend_invitation(session, ctx.workspace, ctx.user, invitation_id)


@router.delete("/workspace/invitations/{invitation_id}", status_code=204)
async def revoke(invitation_id: uuid.UUID, session: SessionDep, ctx: Owner) -> Response:
    await invitations.revoke_invitation(session, ctx.workspace_id, ctx.user, invitation_id)
    return Response(status_code=204)


# ---------- invitations (invitee) ----------
@router.get("/invitations/{token}", response_model=InvitationPreview, dependencies=limited)
async def preview_invitation(token: str, session: SessionDep) -> InvitationPreview:
    """Public: anyone holding the link can see which workspace and role it is for."""
    return await invitations.preview(session, token)


@router.post("/invitations/{token}/accept", response_model=WorkspaceSummary, dependencies=limited)
async def accept_invitation(token: str, session: SessionDep, user: CurrentUser) -> WorkspaceSummary:
    return await invitations.accept(session, user, token)
