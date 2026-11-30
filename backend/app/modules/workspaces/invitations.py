"""Team invitations and member management (owner-only, except accepting/leaving).

Flow: owner invites an email with a role -> we store sha256(token) and email the
link /invite/<token> (the owner can also copy it) -> the invitee signs up with that
email, or logs in, and accepts -> they become a member with that role. Links are
single-use and expire after `invite_ttl_days`.
"""

import html
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.config import get_settings
from app.core.email import Email, get_mailer
from app.core.errors import AppError
from app.core.security import hash_token
from app.modules.auth.models import User
from app.modules.workspaces.models import (
    INVITABLE,
    Role,
    Workspace,
    WorkspaceInvitation,
    WorkspaceMember,
)
from app.modules.workspaces.schemas import (
    InvitationCreate,
    InvitationIssued,
    InvitationPreview,
    InvitationRead,
    InviteStatus,
    WorkspaceSummary,
)

ROLE_BLURB = {
    Role.editor: "create posts with the AI Content Studio and send them for review",
    Role.reviewer: "review drafts, polish them, and approve or request changes",
    Role.owner: "manage the whole workspace",
}


def _status(inv: WorkspaceInvitation, now: datetime | None = None) -> InviteStatus:
    if inv.accepted_at:
        return "accepted"
    if inv.revoked_at:
        return "revoked"
    if inv.expires_at <= (now or datetime.now(UTC)):
        return "expired"
    return "pending"


def _read(inv: WorkspaceInvitation, inviter_name: str | None) -> InvitationRead:
    return InvitationRead(
        id=inv.id,
        email=inv.email,
        role=inv.role,
        status=_status(inv),
        invited_by_name=inviter_name,
        expires_at=inv.expires_at,
        created_at=inv.created_at,
        email_sent_at=inv.email_sent_at,
    )


def invite_url(token: str) -> str:
    return f"{get_settings().app_base_url.rstrip('/')}/invite/{token}"


def _invite_email(
    *, to: str, workspace: str, inviter: str, role: Role, url: str, days: int
) -> Email:
    subject = f"{inviter} invited you to {workspace} on CreatorFlow AI"
    blurb = ROLE_BLURB[role]
    text = (
        f"Hi,\n\n{inviter} invited you to join {workspace} on CreatorFlow AI as {role.value}.\n"
        f"As {role.value} you can {blurb}.\n\n"
        f"Accept the invitation:\n{url}\n\n"
        f"The link works once and expires in {days} days. Sign up or log in with {to}.\n"
        "If you weren't expecting this, you can ignore this email.\n"
    )
    e = html.escape
    page = f"""<div style="font-family:Arial,sans-serif;max-width:520px;color:#1f1d2b">
<h2 style="margin:0 0 12px">Join {e(workspace)} on CreatorFlow AI</h2>
<p><b>{e(inviter)}</b> invited you to join as <b>{e(role.value)}</b>.
As {e(role.value)} you can {e(blurb)}.</p>
<p><a href="{e(url)}" style="display:inline-block;background:#7c5cff;color:#fff;
padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Accept invitation</a></p>
<p style="font-size:12px;color:#6b6880">Or paste this link: {e(url)}<br>
It works once and expires in {days} days. Use <b>{e(to)}</b> to sign up or log in.<br>
If you weren't expecting this, ignore this email.</p></div>"""
    return Email(to=to, subject=subject, text=text, html=page)


async def _issue(
    session: AsyncSession, inv: WorkspaceInvitation, workspace: Workspace, inviter: User
) -> InvitationIssued:
    """Give the invite a fresh token + expiry, email it, and return the link once."""
    s = get_settings()
    token = secrets.token_urlsafe(32)
    inv.token_hash = hash_token(token)
    inv.expires_at = datetime.now(UTC) + timedelta(days=s.invite_ttl_days)
    await session.flush()
    url = invite_url(token)
    mailer = get_mailer()
    sent = await mailer.send(
        _invite_email(
            to=inv.email,
            workspace=workspace.name,
            inviter=inviter.name,
            role=inv.role,
            url=url,
            days=s.invite_ttl_days,
        )
    )
    if sent:
        inv.email_sent_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(inv)
    return InvitationIssued(
        invitation=_read(inv, inviter.name),
        invite_url=url,
        email_sent=sent,
        email_provider=mailer.name,
    )


async def _member_by_email(
    session: AsyncSession, workspace_id: uuid.UUID, email: str
) -> WorkspaceMember | None:
    return await session.scalar(
        select(WorkspaceMember)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == workspace_id, func.lower(User.email) == email)
    )


async def list_invitations(session: AsyncSession, workspace_id: uuid.UUID) -> list[InvitationRead]:
    """Open invitations (pending or expired); accepted/revoked ones drop off the list."""
    rows = await session.execute(
        select(WorkspaceInvitation, User.name)
        .outerjoin(User, User.id == WorkspaceInvitation.invited_by)
        .where(
            WorkspaceInvitation.workspace_id == workspace_id,
            WorkspaceInvitation.accepted_at.is_(None),
            WorkspaceInvitation.revoked_at.is_(None),
        )
        .order_by(WorkspaceInvitation.created_at.desc())
    )
    return [_read(inv, name) for inv, name in rows.all()]


async def create_invitation(
    session: AsyncSession, workspace: Workspace, inviter: User, data: InvitationCreate
) -> InvitationIssued:
    email = str(data.email).lower()
    role = Role(data.role)
    if role not in INVITABLE:
        raise AppError(422, "validation_error", "Invite people as editor or reviewer")
    if await _member_by_email(session, workspace.id, email):
        raise AppError(
            409, "already_member", "This person is already in the workspace", {"field": "email"}
        )
    open_invite = await session.scalar(
        select(WorkspaceInvitation).where(
            WorkspaceInvitation.workspace_id == workspace.id,
            func.lower(WorkspaceInvitation.email) == email,
            WorkspaceInvitation.accepted_at.is_(None),
            WorkspaceInvitation.revoked_at.is_(None),
        )
    )
    if open_invite:
        # Re-inviting the same email replaces the old link (and updates the role).
        open_invite.role = role
        open_invite.invited_by = inviter.id
        inv = open_invite
    else:
        inv = WorkspaceInvitation(
            id=uuid.uuid4(),
            workspace_id=workspace.id,
            email=email,
            role=role,
            invited_by=inviter.id,
            token_hash=secrets.token_hex(32),  # placeholder; _issue sets the real one
            expires_at=datetime.now(UTC),
        )
        session.add(inv)
    audit(
        session,
        actor_id=inviter.id,
        workspace_id=workspace.id,
        action="invite",
        entity="invitation",
        entity_id=inv.id,
        diff={"email": email, "role": role.value},
    )
    return await _issue(session, inv, workspace, inviter)


async def _get_open(
    session: AsyncSession, workspace_id: uuid.UUID, invitation_id: uuid.UUID
) -> WorkspaceInvitation:
    inv = await session.scalar(
        select(WorkspaceInvitation).where(
            WorkspaceInvitation.id == invitation_id,
            WorkspaceInvitation.workspace_id == workspace_id,
        )
    )
    if not inv:
        raise AppError(404, "not_found", "Invitation not found")
    if inv.accepted_at or inv.revoked_at:
        raise AppError(409, "invitation_closed", f"This invitation was already {_status(inv)}")
    return inv


async def resend_invitation(
    session: AsyncSession, workspace: Workspace, inviter: User, invitation_id: uuid.UUID
) -> InvitationIssued:
    inv = await _get_open(session, workspace.id, invitation_id)
    audit(
        session,
        actor_id=inviter.id,
        workspace_id=workspace.id,
        action="resend",
        entity="invitation",
        entity_id=inv.id,
    )
    return await _issue(session, inv, workspace, inviter)


async def revoke_invitation(
    session: AsyncSession, workspace_id: uuid.UUID, actor: User, invitation_id: uuid.UUID
) -> None:
    inv = await _get_open(session, workspace_id, invitation_id)
    inv.revoked_at = datetime.now(UTC)
    audit(
        session,
        actor_id=actor.id,
        workspace_id=workspace_id,
        action="revoke",
        entity="invitation",
        entity_id=inv.id,
        diff={"email": inv.email},
    )
    await session.commit()


async def _by_token(session: AsyncSession, token: str) -> WorkspaceInvitation:
    inv = await session.scalar(
        select(WorkspaceInvitation).where(WorkspaceInvitation.token_hash == hash_token(token))
    )
    if not inv:
        raise AppError(404, "invitation_not_found", "This invitation link isn't valid")
    return inv


async def preview(session: AsyncSession, token: str) -> InvitationPreview:
    inv = await _by_token(session, token)
    ws = await session.get(Workspace, inv.workspace_id)
    inviter = await session.get(User, inv.invited_by) if inv.invited_by else None
    exists = await session.scalar(select(User.id).where(func.lower(User.email) == inv.email))
    assert ws is not None
    return InvitationPreview(
        workspace_name=ws.name,
        role=inv.role,
        email=inv.email,
        invited_by_name=inviter.name if inviter else None,
        expires_at=inv.expires_at,
        status=_status(inv),
        account_exists=exists is not None,
    )


async def join(session: AsyncSession, user: User, token: str) -> Workspace:
    """Validate the token for this user and add the membership (caller commits)."""
    inv = await _by_token(session, token)
    status = _status(inv)
    if status != "pending":
        messages = {
            "accepted": "This invitation was already used",
            "revoked": "This invitation was cancelled by the workspace owner",
            "expired": "This invitation has expired. Ask the owner to resend it",
        }
        raise AppError(410, f"invitation_{status}", messages[status])
    if user.email.lower() != inv.email.lower():
        raise AppError(
            403,
            "invitation_email_mismatch",
            f"This invitation is for {inv.email}. Sign in with that email to accept it.",
        )
    ws = await session.get(Workspace, inv.workspace_id)
    assert ws is not None
    existing = await session.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == ws.id, WorkspaceMember.user_id == user.id
        )
    )
    if not existing:
        session.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role=inv.role))
    inv.accepted_at = datetime.now(UTC)
    inv.accepted_by = user.id
    audit(
        session,
        actor_id=user.id,
        workspace_id=ws.id,
        action="accept",
        entity="invitation",
        entity_id=inv.id,
        diff={"role": inv.role.value},
    )
    return ws


async def accept(session: AsyncSession, user: User, token: str) -> WorkspaceSummary:
    ws = await join(session, user, token)
    await session.commit()
    role = await session.scalar(
        select(WorkspaceMember.role).where(
            WorkspaceMember.workspace_id == ws.id, WorkspaceMember.user_id == user.id
        )
    )
    assert role is not None
    return WorkspaceSummary(id=ws.id, name=ws.name, slug=ws.slug, role=role, timezone=ws.timezone)


# ---------- members ----------
async def _member(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID
) -> WorkspaceMember:
    m = await session.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.user_id == user_id
        )
    )
    if not m:
        raise AppError(404, "not_found", "Member not found")
    return m


async def _owner_count(session: AsyncSession, workspace_id: uuid.UUID) -> int:
    return int(
        await session.scalar(
            select(func.count())
            .select_from(WorkspaceMember)
            .where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role == Role.owner)
        )
        or 0
    )


async def change_role(
    session: AsyncSession, workspace_id: uuid.UUID, actor: User, user_id: uuid.UUID, role: Role
) -> WorkspaceMember:
    m = await _member(session, workspace_id, user_id)
    if (
        m.role == Role.owner
        and role != Role.owner
        and await _owner_count(session, workspace_id) <= 1
    ):
        raise AppError(409, "last_owner", "A workspace needs at least one owner")
    before = m.role
    m.role = role
    audit(
        session,
        actor_id=actor.id,
        workspace_id=workspace_id,
        action="change_role",
        entity="member",
        entity_id=user_id,
        diff={"role": {"from": before.value, "to": role.value}},
    )
    await session.commit()
    await session.refresh(m)
    return m


async def remove_member(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    actor: User,
    actor_role: Role,
    user_id: uuid.UUID,
) -> None:
    """Owners remove anyone; anyone else may only leave (remove themselves)."""
    if actor_role != Role.owner and actor.id != user_id:
        raise AppError(403, "forbidden", "Only owners can remove members")
    m = await _member(session, workspace_id, user_id)
    if m.role == Role.owner and await _owner_count(session, workspace_id) <= 1:
        raise AppError(409, "last_owner", "A workspace needs at least one owner")
    await session.delete(m)
    audit(
        session,
        actor_id=actor.id,
        workspace_id=workspace_id,
        action="remove",
        entity="member",
        entity_id=user_id,
        diff={"role": m.role.value},
    )
    await session.commit()
