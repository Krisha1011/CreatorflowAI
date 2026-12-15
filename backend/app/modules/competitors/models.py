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
    # Our copy of the profile picture (Instagram's link expires after a few days).
    picture_key: Mapped[str | None] = mapped_column(String(200), nullable=True)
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


# ---------------- phase 2: what they post, and ideas for us ----------------
IDEA_STATUSES = ("new", "used", "dismissed")


class CompetitorReport(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """The last analysis of one followed competitor, or of our own account (competitor_id
    is null): the numbers (stats) and what the model saw (insights, with post references).
    Our own report also holds the gaps."""

    __tablename__ = "competitor_reports"

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    competitor_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("competitors.id", ondelete="CASCADE"), nullable=True
    )
    run_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("workflow_runs.id", ondelete="SET NULL"), nullable=True
    )
    username: Mapped[str] = mapped_column(String(30), default="")
    stats: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    insights: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")


class CompetitorPost(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """One of a competitor's best recent posts: the evidence behind an insight or an idea,
    and what the originality check compares our drafts with. Captions are deleted after
    POST_DAYS."""

    __tablename__ = "competitor_posts"
    __table_args__ = (UniqueConstraint("competitor_id", "media_id"),)

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    competitor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("competitors.id", ondelete="CASCADE"), index=True
    )
    media_id: Mapped[str] = mapped_column(String(40))
    permalink: Mapped[str] = mapped_column(String(300), default="")
    caption: Mapped[str] = mapped_column(Text, default="")
    format: Mapped[str] = mapped_column(String(12), default="photo")
    likes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    comments: Mapped[int] = mapped_column(Integer, default=0)
    posted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    relative: Mapped[float] = mapped_column(Float, default=1.0)  # x the account's average
    # A small copy of the post's picture in our storage (Instagram's links expire).
    thumb_key: Mapped[str | None] = mapped_column(String(200), nullable=True)


class ContentIdea(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """A post idea for our brand, from what works for the competitors we follow."""

    __tablename__ = "content_ideas"
    __table_args__ = (Index("ix_content_ideas_brand_status", "brand_id", "status"),)

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    run_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("workflow_runs.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(200))
    format: Mapped[str] = mapped_column(String(24), default="social_caption")
    hook: Mapped[str] = mapped_column(String(300), default="")
    brief: Mapped[str] = mapped_column(Text, default="")
    why: Mapped[str] = mapped_column(Text, default="")
    # How the idea suits our brand's voice and customers ('' on older ideas).
    fits_brand: Mapped[str] = mapped_column(Text, default="", server_default="")
    # Ready to post: what to photograph or film (steps), the words and the hashtags.
    shots: Mapped[list[Any]] = mapped_column(JSONB, default=list, server_default="[]")
    caption: Mapped[str] = mapped_column(Text, default="", server_default="")
    hashtags: Mapped[list[Any]] = mapped_column(JSONB, default=list, server_default="[]")
    # [{text, username, permalink}]: the competitor posts behind the idea.
    evidence: Mapped[list[Any]] = mapped_column(JSONB, default=list, server_default="[]")
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("brand_assets.id", ondelete="SET NULL"), nullable=True
    )
    product_name: Mapped[str] = mapped_column(String(200), default="")
    # How the post looks: {style, words, stickers, scene}; the page draws the words and
    # stickers on the picture ({} on older ideas).
    look: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    # The picture the image model drew for the idea (no words on it).
    picture_key: Mapped[str | None] = mapped_column(String(200), nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="new")
    rank: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # best first
    # A ready-made post for the best ideas: {payload, validation, request, model,
    # assumptions}. It only becomes a real post (content_id) when someone picks it.
    draft: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    content_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("content_assets.id", ondelete="SET NULL"), nullable=True
    )
