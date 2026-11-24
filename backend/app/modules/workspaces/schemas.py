import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr

from app.modules.workspaces.models import Role


class WorkspaceSummary(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    role: Role
    timezone: str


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
