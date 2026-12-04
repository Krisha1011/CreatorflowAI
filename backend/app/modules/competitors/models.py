"""Competitors of a brand: suggested by the discovery agent or added by the owner.

Only the public profile numbers and the reasons are kept. Captions are read to score an
account and then dropped (the run's checkpoint is deleted when it ends).
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import Timestamps, UUIDPk, WorkspaceScoped

# suggested -> tracked (the owner follows it, at most MAX_TRACKED) or dismissed
# (dismissed accounts aren't suggested again).
COMPETITOR_STATUSES = ("suggested", "tracked", "dismissed")
# direct_rival: close and about our size; leader: close and much bigger.
COMPETITOR_LABELS = ("direct_rival", "leader")
# Where the account came from.
COMPETITOR_SOURCES = ("owner", "search", "model", "website", "own_mentions", "snowball")


class Competitor(UUIDPk, Timestamps, WorkspaceScoped, Base):
    __tablename__ = "competitors"
    __table_args__ = (
        UniqueConstraint("brand_id", "key"),
        Index("ix_competitors_brand_status", "brand_id", "status"),
    )

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    # The Instagram username, or the website's host for a website-only competitor.
    key: Mapped[str] = mapped_column(String(200))
    username: Mapped[str | None] = mapped_column(String(30), nullable=True)
    name: Mapped[str] = mapped_column(String(200), default="")
    biography: Mapped[str] = mapped_column(Text, default="")
    website: Mapped[str | None] = mapped_column(String(300), nullable=True)
    picture_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    followers: Mapped[int | None] = mapped_column(Integer, nullable=True)
    media_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    engagement_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_post_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    market: Mapped[str] = mapped_column(String(80), default="")
    label: Mapped[str] = mapped_column(String(16), default="direct_rival")
    score: Mapped[int] = mapped_column(Integer, default=0)
    reasons: Mapped[list[Any]] = mapped_column(JSONB, default=list, server_default="[]")
    source: Mapped[str] = mapped_column(String(16), default="search")
    status: Mapped[str] = mapped_column(String(12), default="suggested")
    run_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("workflow_runs.id", ondelete="SET NULL"), nullable=True
    )
    added_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
