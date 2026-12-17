import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, StringConstraints

from app.modules.workspaces.models import Role


class WorkspaceSummary(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    role: Role
    timezone: str


class WorkspaceUpdate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class MemberUser(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    email: EmailStr
    avatar_url: str | None


class MemberRead(BaseModel):
    user: MemberUser
    role: Role
    joined_at: datetime


class MemberList(BaseModel):
    items: list[MemberRead]


InviteStatus = Literal["pending", "accepted", "revoked", "expired"]


class InvitationCreate(BaseModel):
    email: EmailStr
    role: Literal["editor", "reviewer"]


class InvitationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: EmailStr
    role: Role
    status: InviteStatus
    invited_by_name: str | None
    expires_at: datetime
    created_at: datetime
    email_sent_at: datetime | None


class InvitationList(BaseModel):
    items: list[InvitationRead]


class InvitationIssued(BaseModel):
    """Returned only to the owner who created/resent it: the link is shown once."""

    invitation: InvitationRead
    invite_url: str
    email_sent: bool
    email_provider: str


class InvitationPreview(BaseModel):
    """What the invitee sees before accepting (public, needs the token)."""

    workspace_name: str
    role: Role
    email: EmailStr
    invited_by_name: str | None
    expires_at: datetime
    status: InviteStatus
    account_exists: bool


class MemberUpdate(BaseModel):
    role: Role
