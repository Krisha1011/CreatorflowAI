import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.modules.content.schemas import DraftPayload, ValidationReport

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


# ---------------- phase 2: insights and post ideas ----------------
PostFormat = Literal["reel", "carousel", "photo", "video"]
IdeaStatus = Literal["new", "used", "dismissed"]
IdeaFormat = Literal["social_caption", "carousel_outline"]


class FormatStat(BaseModel):
    count: int
    share: float  # of the account's recent posts
    relative: float  # engagement compared with the account's average (1.0 = usual)


class TopPost(BaseModel):
    n: int
    permalink: str
    format: PostFormat
    relative: float
    likes: int | None
    comments: int
    timestamp: str | None
    caption: str  # a short excerpt, for context; never copied into our posts
    image_url: str | None = None  # our stored copy of its picture (a signed link)


class AccountStats(BaseModel):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    posts: int = 0
    followers: int = 0
    posts_per_week: float | None = None
    top_days: list[str] = Field(default_factory=list)
    formats: dict[str, FormatStat] = Field(default_factory=dict)
    best_format: PostFormat | None = None
    engagement_rate: float | None = None
    hashtags_per_post: float | None = None
    top_hashtags: list[str] = Field(default_factory=list)
    caption_words: int | None = None
    question_share: float | None = None
    top: list[TopPost] = Field(default_factory=list)


class Point(BaseModel):
    text: str
    posts: list[int]  # the post numbers (TopPost.n / the account's recent posts) behind it


class CompetitorInsight(BaseModel):
    competitor_id: uuid.UUID
    username: str
    name: str
    picture_url: str | None
    stats: AccountStats
    themes: list[Point]
    hooks: list[Point]
    offers: list[Point]
    tone: str
    visual_style: str


class Gap(BaseModel):
    text: str
    usernames: list[str]


class Evidence(BaseModel):
    username: str
    permalink: str
    text: str


MoveKind = Literal[
    "ambassador",
    "sponsorship",
    "collaboration",
    "launch",
    "campaign",
    "event",
    "store",
    "offer",
    "other",
]


class MoveSource(BaseModel):
    url: str
    title: str


class MovePost(BaseModel):
    n: int
    permalink: str


class Move(BaseModel):
    """Something a competitor did beyond its posts: a signing, a sponsorship, a launch."""

    username: str
    name: str
    kind: MoveKind
    headline: str
    detail: str
    date: str  # YYYY-MM-DD, YYYY-MM or ""
    for_you: str  # what we could do in response
    sources: list[MoveSource]  # the search results behind it
    post: MovePost | None  # or their post that shows it


class ReadyPost(BaseModel):
    """A finished post written for an idea. It isn't in Content until someone picks it."""

    payload: DraftPayload
    validation: ValidationReport


class IdeaRead(BaseModel):
    id: uuid.UUID
    title: str
    format: IdeaFormat
    hook: str
    brief: str
    why: str
    evidence: list[Evidence]
    product_id: uuid.UUID | None
    product_name: str
    status: IdeaStatus
    created_at: datetime
    rank: int = 0
    draft: ReadyPost | None = None
    content_id: uuid.UUID | None = None  # the post made from it


class OwnInsight(BaseModel):
    username: str
    stats: AccountStats


class InsightsRead(BaseModel):
    run: DiscoveryRun | None  # the latest analysis run
    analysed_at: datetime | None
    stale: bool  # the followed competitors changed since the last analysis
    next_analysis_at: datetime | None  # when "Analyse" works again (null: now)
    own: OwnInsight | None
    competitors: list[CompetitorInsight]
    gaps: list[Gap]
    moves: list[Move]
    # Google's search suggestions for the moves found in its news (HTML, for a sandboxed
    # frame); Google asks for them next to what came from a search. '' when none.
    search_suggestions: str = ""
    ideas: list[IdeaRead]  # new and used ones; dismissed ones are left out
    auto_every_days: int  # the analysis runs again by itself this often


class IdeaUsed(BaseModel):
    content_id: uuid.UUID


class IdeaUpdate(BaseModel):
    status: IdeaStatus
