import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import Timestamps, UUIDPk, WorkspaceScoped


class Campaign(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """Groups content around one objective and date range. Drafts link via campaign_id."""

    __tablename__ = "campaigns"

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100))
    objective: Mapped[str] = mapped_column(String(40))
    audience_message: Mapped[str] = mapped_column(Text)
    # Stored in UTC; the UI converts from/to the workspace time zone.
    start_date: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    end_date: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    channels: Mapped[list[str]] = mapped_column(JSONB, default=list)
    status: Mapped[str] = mapped_column(String(16), default="planning")
    planned_count: Mapped[int] = mapped_column(Integer, default=0)
    # {theme, pillars[], content_mix{format: n}} from the Strategy agent.
    strategy: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    # The latest "AI campaign outline" agent run.
    run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Campaign review: the editor sends the whole campaign; a reviewer decides on it whole.
    submitted_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # The latest decision: approved | changes_requested (None until someone decides).
    review_decision: Mapped[str | None] = mapped_column(String(24), nullable=True)
    review_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
