import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Index, Integer, Numeric, String, Text, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import SoftDelete, Timestamps, UUIDPk, WorkspaceScoped


class ContentAsset(UUIDPk, Timestamps, SoftDelete, WorkspaceScoped, Base):
    """A piece of content. `current`/`validation`/`sources` mirror its latest version
    so lists and the editor read one row; history lives in content_versions."""

    __tablename__ = "content_assets"
    __table_args__ = (
        Index("ix_content_assets_ws_status", "workspace_id", "status"),
        Index("ix_content_assets_ws_updated", "workspace_id", "updated_at"),
        Index("ix_content_assets_status_scheduled", "status", "scheduled_at"),
    )

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    # Campaigns arrive in Phase 6; the column exists now so drafts can be linked later.
    campaign_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    # The agent run that wrote it (Phase 5).
    run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(200))
    format: Mapped[str] = mapped_column(String(32))
    platform: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16), default="draft")
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    brief: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    current: Mapped[dict[str, Any]] = mapped_column(JSONB)
    validation: Mapped[dict[str, Any]] = mapped_column(JSONB)
    sources: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    review_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Publishing (Phase 6). external_id doubles as the idempotency guard: once set,
    # a retry never calls the publisher again for the same item.
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    external_id: Mapped[str | None] = mapped_column(String(200), nullable=True)
    publish_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    publish_attempts: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # The post's current images (Phase 7): [{id, slot, key, width, height, source,
    # model, prompt, product_id, created_at}]; slot 0 = the post image or slide 1.
    images: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default="[]")

    @property
    def image_error(self) -> str | None:
        """Why the last image step made no (or not all) images; None when fine."""
        value = (self.brief or {}).get("image_error")
        return str(value) if value else None

    @property
    def image_pending(self) -> bool:
        """A regenerate request is queued or running."""
        return bool((self.brief or {}).get("image_pending"))

    @property
    def reel(self) -> dict[str, Any] | None:
        """Reels: the finished video's project and version (kept in `brief`)."""
        value = (self.brief or {}).get("reel")
        return value if isinstance(value, dict) else None

    @property
    def ai_revision(self) -> dict[str, Any] | None:
        """The last AI rewrite made from a reviewer's request (kept in `brief`)."""
        value = (self.brief or {}).get("ai_revision")
        return value if isinstance(value, dict) else None


class ContentStatusHistory(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """Every status change of a content item: who/what moved it, from where to where."""

    __tablename__ = "content_status_history"

    content_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("content_assets.id", ondelete="CASCADE"), index=True
    )
    from_status: Mapped[str | None] = mapped_column(String(16), nullable=True)
    to_status: Mapped[str] = mapped_column(String(16))
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # "user", "agent" (a workflow node), "publisher"
    source: Mapped[str] = mapped_column(String(16), default="user")
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class ContentVersion(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """Immutable history: every generation and every manual edit is a new row."""

    __tablename__ = "content_versions"
    __table_args__ = (
        Index("ix_content_versions_content_version", "content_id", "version", unique=True),
    )

    content_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("content_assets.id", ondelete="CASCADE"), index=True
    )
    version: Mapped[int] = mapped_column(Integer)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    validation: Mapped[dict[str, Any]] = mapped_column(JSONB)
    sources: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    assumptions: Mapped[list[str]] = mapped_column(JSONB, default=list)
    edited_by_user: Mapped[bool] = mapped_column(default=False)
    author: Mapped[str] = mapped_column(String(120))
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    model: Mapped[str | None] = mapped_column(String(100), nullable=True)
    prompt_version: Mapped[str | None] = mapped_column(String(100), nullable=True)
    guideline_version: Mapped[int | None] = mapped_column(Integer, nullable=True)


class LLMCall(UUIDPk, Timestamps, Base):
    """One row per model call: feeds the cost/latency dashboard and the eval report."""

    __tablename__ = "llm_calls"
    __table_args__ = (Index("ix_llm_calls_ws_created", "workspace_id", "created_at"),)

    workspace_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=True
    )
    job_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    node: Mapped[str | None] = mapped_column(String(48), nullable=True)
    purpose: Mapped[str] = mapped_column(String(64))  # e.g. content_create, content_revise
    model: Mapped[str] = mapped_column(String(100))
    prompt_version: Mapped[str] = mapped_column(String(100))
    tokens_in: Mapped[int] = mapped_column(Integer, default=0)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float] = mapped_column(Numeric(10, 6), default=0)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(16), default="ok")  # ok | error
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
