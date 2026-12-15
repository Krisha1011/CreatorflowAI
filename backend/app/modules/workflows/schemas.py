import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.modules.content.schemas import ContentRead, GenerateIn

RunStatus = Literal[
    "queued", "running", "awaiting_approval", "awaiting_input", "completed", "failed"
]
StepStatus = Literal["running", "completed", "failed", "skipped"]
Intent = Literal[
    "single_post",
    "campaign",
    "revise",
    "onboarding",
    "brand_update",
    "competitor_discovery",
    "competitor_insights",
]
Channel = Literal["instagram", "linkedin", "facebook"]

_REQUIRED = ConfigDict(json_schema_serialization_defaults_required=True)


class SinglePostRunIn(GenerateIn):
    intent: Literal["single_post"] = "single_post"


class CampaignRunIn(BaseModel):
    intent: Literal["campaign"] = "campaign"
    brand_id: uuid.UUID
    campaign_id: uuid.UUID | None = None  # link the drafts to a Campaign (Phase 6)
    objective: str = Field(min_length=10, max_length=2000)
    channels: list[Channel] = Field(min_length=1, max_length=3)
    posts: int = Field(default=3, ge=2, le=5)
    tone: str = Field(default="Friendly and engaging", max_length=60)
    goal: str = Field(default="Brand awareness", max_length=60)
    # Off: the posts are written from the brand profile only, no uploaded files read.
    use_documents: bool = True

    @field_validator("channels")
    @classmethod
    def _unique(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(v))


RunCreate = Annotated[SinglePostRunIn | CampaignRunIn, Field(discriminator="intent")]


class RunRead(BaseModel):
    model_config = _REQUIRED

    id: uuid.UUID
    intent: Intent
    status: RunStatus
    approval_status: Literal["none", "pending", "approved", "changes_requested"]
    brand_id: uuid.UUID
    title: str
    started_at: datetime
    duration_ms: int | None
    total_tokens: int
    # Costs are None for anyone but the owner.
    cost_usd: float | None
    text_cost_usd: float | None  # the text model's share of cost_usd
    image_cost_usd: float | None  # the image model's share
    trace_id: str


class StepRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    node: str
    status: StepStatus
    input_summary: str
    output_summary: str
    latency_ms: int
    tokens_in: int
    tokens_out: int
    error: str | None
    started_at: datetime


class SlotProposal(BaseModel):
    content_id: uuid.UUID
    title: str
    platform: str
    format: str
    slot: datetime


class Strategy(BaseModel):
    theme: str = ""
    pillars: list[str] = Field(default_factory=list)
    posts: list[dict[str, Any]] = Field(default_factory=list)


class RunDetail(RunRead):
    request: dict[str, Any]
    # The campaign this run drafts for: its posts are reviewed with that campaign.
    campaign_id: uuid.UUID | None
    error: str | None
    review_comment: str | None
    llm_calls: int
    steps: list[StepRead]
    drafts: list[ContentRead]
    strategy: Strategy | None
    schedule_proposal: list[SlotProposal]


class RunList(BaseModel):
    items: list[RunRead]
    next_cursor: str | None = None


class RunReviewIn(BaseModel):
    comment: str | None = Field(default=None, max_length=2000)


NO_COST: dict[str, None] = {"cost_usd": None, "text_cost_usd": None, "image_cost_usd": None}
