"""Onboarding (one per workspace) and brand change proposals.

Only what the owner needs is stored: their answers, the drafted profile and the
photos they chose to keep. Never the whole Instagram feed.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Index, String, Text, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import Timestamps, UUIDPk, WorkspaceScoped

# answering -> running -> [needs_input -> running] -> draft_ready -> done
# ("samples" is from before setup stopped writing sample posts; it reads as done)
# ("skipped" when the owner sets the brand up by hand; "failed" lets them retry)
ONBOARDING_STATUSES = (
    "answering",
    "running",
    "needs_input",
    "draft_ready",
    "samples",
    "done",
    "skipped",
    "failed",
)


class OnboardingSession(UUIDPk, Timestamps, WorkspaceScoped, Base):
    __tablename__ = "onboarding_sessions"
    __table_args__ = (UniqueConstraint("workspace_id"),)

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    run_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("workflow_runs.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(24), default="answering")
    answers: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    # What the run is waiting on: follow-up questions, the draft or the sample posts.
    pending: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


PROPOSAL_SOURCES = ("document", "product_photo", "manual_edit")
PROPOSAL_STATUSES = ("pending", "accepted", "dismissed")


class BrandProposal(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """One suggested change to a brand's profile. Nothing applies without Accept."""

    __tablename__ = "brand_proposals"
    __table_args__ = (Index("ix_brand_proposals_brand_status", "brand_id", "status"),)

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    source: Mapped[str] = mapped_column(String(24))  # document | product_photo | manual_edit
    source_ref: Mapped[str | None] = mapped_column(String(200), nullable=True)  # e.g. a file name
    field: Mapped[str] = mapped_column(String(48))  # a profile field, e.g. notes
    current_value: Mapped[Any] = mapped_column(JSONB, nullable=True)
    proposed_value: Mapped[Any] = mapped_column(JSONB)
    evidence: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="pending")
    decided_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
