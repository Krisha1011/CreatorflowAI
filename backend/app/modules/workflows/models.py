import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Index, Integer, Numeric, String, Text, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import Timestamps, UUIDPk, WorkspaceScoped


class WorkflowRun(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """One execution of the agent graph. Its LangGraph checkpoints are keyed by `id`."""

    __tablename__ = "workflow_runs"
    __table_args__ = (Index("ix_workflow_runs_ws_created", "workspace_id", "created_at"),)

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    intent: Mapped[str] = mapped_column(String(32))  # single_post | campaign
    title: Mapped[str] = mapped_column(String(200))
    # queued | running | awaiting_approval | completed | failed
    status: Mapped[str] = mapped_column(String(24), default="queued", index=True)
    # none | pending | approved | changes_requested
    approval_status: Mapped[str] = mapped_column(String(24), default="none")
    request: Mapped[dict[str, Any]] = mapped_column(JSONB)
    # content_ids, strategy, schedule_proposal (written as nodes finish)
    result: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    trace_id: Mapped[str] = mapped_column(String(64))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    llm_calls: Mapped[int] = mapped_column(Integer, default=0)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float] = mapped_column(Numeric(10, 6), default=0)


class WorkflowStep(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """One node execution: what went in, what came out, how long, how many tokens."""

    __tablename__ = "workflow_steps"

    run_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workflow_runs.id", ondelete="CASCADE"), index=True
    )
    node: Mapped[str] = mapped_column(String(48))
    status: Mapped[str] = mapped_column(String(16))  # running | completed | failed | skipped
    input_summary: Mapped[str] = mapped_column(Text, default="")
    output_summary: Mapped[str] = mapped_column(Text, default="")
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    tokens_in: Mapped[int] = mapped_column(Integer, default=0)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
