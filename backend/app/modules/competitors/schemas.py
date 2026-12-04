import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

CompetitorStatus = Literal["suggested", "tracked", "dismissed"]
CompetitorLabel = Literal["direct_rival", "leader"]


class CompetitorRead(BaseModel):
    id: uuid.UUID
    username: str | None
    name: str
    biography: str
    website: str | None
    picture_url: str | None
    followers: int | None
    engagement_rate: float | None
    last_post_at: datetime | None
    market: str
    label: CompetitorLabel
    score: int
    reasons: list[str]
    source: str
    status: CompetitorStatus
    created_at: datetime


class DiscoveryRun(BaseModel):
    id: uuid.UUID
    status: str
    error: str | None
    created_at: datetime


class CompetitorList(BaseModel):
    market: str  # where we look ("India"); the owner can change it
    max_tracked: int
    instagram_connected: bool  # needed to check accounts
    run: DiscoveryRun | None  # the latest discovery run
    items: list[CompetitorRead]  # followed and suggested
    dismissed: list[CompetitorRead]  # hidden and never suggested again, until undone


class DiscoverIn(BaseModel):
    market: str | None = Field(default=None, max_length=80)


class CompetitorIn(BaseModel):
    """Add one by hand: an Instagram username (or link), or a website."""

    username: str | None = Field(default=None, max_length=200)
    website: str | None = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def one_of(self) -> "CompetitorIn":
        if not (self.username or "").strip() and not (self.website or "").strip():
            raise ValueError("Give an Instagram username or a website")
        return self


class CompetitorUpdate(BaseModel):
    status: CompetitorStatus
