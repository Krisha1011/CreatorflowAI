"""Typed workflow state. Only plain JSON-able data: it is checkpointed to Postgres.

No tokens, API keys or secrets ever go in here; tools look things up server-side
from workspace_id / brand_id.
"""

from typing import Any, Literal, TypedDict

Intent = Literal["single_post", "campaign", "revise"]
ApprovalStatus = Literal["none", "pending", "approved", "changes_requested"]


class Slot(TypedDict):
    """One post to write: where it goes and what it should say."""

    key: str
    format: str
    platform: str
    brief: str
    tone: str
    goal: str
    angle: str
    product_id: str | None  # the product photo for the image (Phase 7)


class Draft(TypedDict, total=False):
    key: str
    format: str
    platform: str
    request: dict[str, Any]  # the GenerateIn-shaped brief for this post
    payload: dict[str, Any]  # DraftPayload
    assumptions: list[str]
    sources_used: list[int]
    sources: list[dict[str, str]]  # [{chunk_id, label}]
    model: str
    validation: dict[str, Any]  # ValidationReport
    revisions: int
    content_id: str


class WorkflowState(TypedDict, total=False):
    run_id: str
    trace_id: str
    workspace_id: str
    user_id: str
    brand_id: str
    request: dict[str, Any]
    intent: Intent
    constraints: dict[str, Any]  # channels, formats, tone, goal, post count
    slots: list[Slot]
    brand_context: dict[str, Any]  # guideline version + retrieved passages
    strategy: dict[str, Any] | None
    drafts: list[Draft]
    visual_briefs: list[dict[str, Any]]
    schedule_proposal: list[dict[str, Any]]
    validation: dict[str, Any]  # per-draft error/warning counts
    approval_status: ApprovalStatus
    review_comment: str | None
    errors: list[dict[str, Any]]
    revision_count: int
    # revise intent: what the reviewer (and editor) asked to change, applied once.
    feedback: str | None
    feedback_done: bool
