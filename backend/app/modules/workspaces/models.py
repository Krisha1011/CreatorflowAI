import enum
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, Enum, ForeignKey, String, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import Timestamps, UUIDPk


class Role(enum.StrEnum):
    owner = "owner"
    editor = "editor"
    reviewer = "reviewer"


# Explicit permission sets (reviewer and editor are peers with different rights).
# Editors create (brands, knowledge, generation) and send for review; reviewers
# approve or send back, and may polish a draft's wording while reviewing.
CAN_EDIT: frozenset[Role] = frozenset({Role.owner, Role.editor})
CAN_EDIT_CONTENT: frozenset[Role] = frozenset({Role.owner, Role.editor, Role.reviewer})
CAN_REVIEW: frozenset[Role] = frozenset({Role.owner, Role.reviewer})
OWNER_ONLY: frozenset[Role] = frozenset({Role.owner})
# AI cost (money) is the owner's; everyone else gets it blank.
SEES_COST: frozenset[Role] = OWNER_ONLY
INVITABLE: frozenset[Role] = frozenset({Role.editor, Role.reviewer})


class Workspace(UUIDPk, Timestamps, Base):
    __tablename__ = "workspaces"

    name: Mapped[str] = mapped_column(String(120))
    slug: Mapped[str] = mapped_column(String(140), unique=True, index=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata")
    plan: Mapped[str] = mapped_column(String(32), default="free")
    settings_json: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)


class WorkspaceMember(UUIDPk, Timestamps, Base):
    __tablename__ = "workspace_members"
    __table_args__ = (UniqueConstraint("workspace_id", "user_id"),)

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[Role] = mapped_column(Enum(Role, name="workspace_role"))


class WorkspaceInvitation(UUIDPk, Timestamps, Base):
    """A single-use, expiring invite. Only the SHA-256 of the link token is stored."""

    __tablename__ = "workspace_invitations"

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workspaces.id", ondelete="CASCADE"), index=True
    )
    email: Mapped[str] = mapped_column(String(320), index=True)
    role: Mapped[Role] = mapped_column(Enum(Role, name="workspace_role", create_type=False))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    invited_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    accepted_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    email_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
