import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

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
IdeaFormat = Literal["social_caption", "carousel_outline", "reel"]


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
    hashtags: list[str] = Field(default_factory=list)  # from the caption, which has none left


class DayStat(BaseModel):
    posts: int  # posts that went out on this weekday
    relative: float | None  # how they did against the account's usual; None with no posts


class AccountStats(BaseModel):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    posts: int = 0
    followers: int = 0
    posts_per_week: float | None = None
    top_days: list[str] = Field(default_factory=list)
    week: list[DayStat] = Field(default_factory=list)  # Monday to Sunday; [] in older analyses
    formats: dict[str, FormatStat] = Field(default_factory=dict)
    best_format: PostFormat | None = None
    engagement_rate: float | None = None
    hashtags_per_post: float | None = None
    top_hashtags: list[str] = Field(default_factory=list)
    caption_words: int | None = None
    question_share: float | None = None
    top: list[TopPost] = Field(default_factory=list)
    recent: list[TopPost] = Field(default_factory=list)  # newest first; [] in older analyses


class Point(BaseModel):
    text: str
    posts: list[int]  # the post numbers (TopPost.n / the account's recent posts) behind it


class VsYou(BaseModel):
    """Their best photo or carousel (never a reel) that shows a product like ours, our photo
    or carousel that shows the same kind of product, a line on what each shows, in plain
    words what theirs does that ours doesn't, and the tip: what to do in our next post
    ("In your next post, …"). Post numbers are TopPost.n (theirs, ours)."""

    their_post: int
    your_post: int | None  # None when none of ours shows the same kind of product
    product: str = ""  # the kind of product theirs shows, e.g. "running shoes"
    their_shows: str = ""  # one line on what their post shows
    your_shows: str = ""  # one line on what ours shows
    difference: str  # '' when we have no post of the same kind to compare
    tip: str
    # Why their picture grabs attention, in lively everyday words ('' for older analyses).
    why_it_works: str = ""
    # Two or three fun things to add to our picture (or a new one) so it feels as lively.
    fun_ideas: list[str] = []
    # A pair the owner picked: False when the two show different kinds of product (the words
    # then compare how each picture shows its own). None for the pair the analysis matched.
    same_product: bool | None = None


class PairIn(BaseModel):
    """A pair to compare on the Compare page: one of their posts and one of ours (TopPost.n),
    both photos or carousels."""

    their_post: int = Field(ge=1)
    your_post: int = Field(ge=1)


class PostNote(BaseModel):
    """What one of their posts shows, and for their best ones why people liked it."""

    n: int  # TopPost.n
    summary: str
    why: str  # '' for posts that aren't among their best


class Rewrite(BaseModel):
    """One of their newest posts (TopPost.n), with a better way to write ours."""

    n: int
    tip: str
    caption: str  # ready to copy; ours, about our products
    hashtags: list[str]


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
    vs_you: VsYou | None = None  # their product post next to ours, when the model saw both
    notes: list[PostNote] = Field(default_factory=list)  # [] in older analyses
    rewrites: list[Rewrite] = Field(default_factory=list)  # [] in older analyses


class GapExample(BaseModel):
    username: str
    permalink: str
    image_url: str | None  # our stored copy of its picture (a signed link)


class Gap(BaseModel):
    text: str
    usernames: list[str]
    example: GapExample | None = None  # one of their posts that shows it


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


class IdeaLook(BaseModel):
    """How a post idea looks: the page draws the words and stickers on its picture."""

    style: Literal["bold", "doodle", "clean"] = "bold"
    words: str = ""  # written on the picture, in the brand's voice
    stickers: list[str] = Field(default_factory=list)
    scene: str = ""  # what the picture shows; for a reel, where to film it (setting, light)
    vibe: str = ""  # a reel only: how it's filmed and cut (camera, pace, music mood)


class IdeaRead(BaseModel):
    id: uuid.UUID
    title: str
    format: IdeaFormat
    hook: str
    brief: str
    why: str
    fits_brand: str = ""  # how it suits our brand's voice and customers ('' on older ideas)
    shots: list[str] = Field(default_factory=list)  # what to photograph or film, in order
    caption: str = ""  # the words to post, ready to copy ('' on older ideas)
    hashtags: list[str] = Field(default_factory=list)
    evidence: list[Evidence]
    product_id: uuid.UUID | None
    product_name: str
    status: IdeaStatus
    created_at: datetime
    rank: int = 0
    content_id: uuid.UUID | None = None  # the post made from it
    look: IdeaLook | None = None  # None on older ideas
    picture_url: str | None = None  # drawn by the image model; None if it couldn't be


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


class IdeaUpdate(BaseModel):
    status: IdeaStatus
