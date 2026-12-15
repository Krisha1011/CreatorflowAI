import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.modules.brands.schemas import Platform

Objective = Literal["Brand awareness", "Engagement", "Lead generation", "Sales / conversion"]
StoredStatus = Literal["planning", "active", "completed", "archived"]
# needs_review is derived: a live campaign with drafts waiting for a reviewer.
CampaignStatus = Literal["planning", "active", "needs_review", "completed", "archived"]
# Derived from the posts: the campaign is sent for review and decided as one package.
ReviewState = Literal["not_sent", "in_review", "changes_requested", "approved"]

_REQUIRED = ConfigDict(json_schema_serialization_defaults_required=True)


class CampaignStrategy(BaseModel):
    model_config = _REQUIRED

    theme: str = ""
    pillars: list[str] = Field(default_factory=list)
    content_mix: dict[str, int] = Field(default_factory=dict)


class _Dates(BaseModel):
    @model_validator(mode="after")
    def _order(self) -> "_Dates":
        start = getattr(self, "start_date", None)
        end = getattr(self, "end_date", None)
        if start and end and end < start:
            raise ValueError("End date must be on or after the start date")
        return self


class CampaignCreate(_Dates):
    brand_id: uuid.UUID
    name: str = Field(min_length=1, max_length=100)
    objective: Objective
    audience_message: str = Field(min_length=10, max_length=2000)
    start_date: datetime
    end_date: datetime
    channels: list[Platform] = Field(min_length=1, max_length=4)
    # Start the agents right away ("Create AI campaign outline").
    generate: bool = True
    posts: int = Field(default=5, ge=2, le=5)
    # How the drafted posts should sound (the brand voice still applies).
    tone: str = Field(default="Friendly and engaging", min_length=1, max_length=60)
    # Off: written from the brand profile only, without reading the uploaded files.
    use_documents: bool = True


class CampaignUpdate(_Dates):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    objective: Objective | None = None
    audience_message: str | None = Field(default=None, min_length=10, max_length=2000)
    start_date: datetime | None = None
    end_date: datetime | None = None
    channels: list[Platform] | None = Field(default=None, min_length=1, max_length=4)
    status: StoredStatus | None = None


class GenerateOutlineIn(BaseModel):
    posts: int = Field(default=5, ge=2, le=5)
    use_documents: bool = True


class CampaignDecisionIn(BaseModel):
    comment: str | None = Field(default=None, max_length=2000)


class CampaignRead(BaseModel):
    model_config = _REQUIRED

    id: uuid.UUID
    brand_id: uuid.UUID
    name: str
    objective: Objective
    audience_message: str
    start_date: datetime
    end_date: datetime
    channels: list[Platform]
    status: CampaignStatus
    planned_count: int
    approved_count: int
    in_review_count: int
    draft_count: int
    # Drafts that can't go for review until their validation errors are fixed.
    blocked_count: int
    # Drafts a reviewer sent back with a comment, waiting for the editor.
    sent_back_count: int
    review_state: ReviewState
    review_comment: str | None
    submitted_at: datetime | None
    reviewed_at: datetime | None
    strategy: CampaignStrategy | None
    run_id: uuid.UUID | None
    run_status: str | None
    created_at: datetime


class CampaignList(BaseModel):
    items: list[CampaignRead]
    next_cursor: str | None = None
