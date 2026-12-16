import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.brands.schemas import HexColor, Platform

_REQUIRED = ConfigDict(json_schema_serialization_defaults_required=True)

Kind = Literal["creator", "brand", "agency"]
Goal = Literal["comment", "follow", "buy", "book", "visit"]
Status = Literal[
    "not_started",  # a workspace from before onboarding existed: nothing to resume
    "answering",
    "running",
    "needs_input",
    "draft_ready",
    "done",
    "skipped",
    "failed",
]
Term = Annotated[str, Field(min_length=1, max_length=80)]


class OnboardingAnswers(BaseModel):
    """Step 2 of the wizard. Every question can be skipped."""

    kind: Kind | None = None
    about: str = Field(default="", max_length=300)  # what they post about, in one line
    goal: Goal | None = None  # what followers should do
    website: str = Field(default="", max_length=300)
    # Who customers compare them with: Instagram names or websites ("@puma, nike.com").
    # Used by competitor discovery after onboarding, not by the profile draft.
    rivals: str = Field(default="", max_length=300)


class DraftProfile(BaseModel):
    """The drafted profile, as the owner sees and edits it before Confirm."""

    model_config = _REQUIRED

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    industry: str | None = Field(default=None, max_length=120)
    website: str | None = Field(default=None, max_length=300)
    primary_platform: Platform = "instagram"
    colors: list[HexColor] = Field(default_factory=list, max_length=4)
    handle: str = Field(default="", max_length=60)
    logo_url: str | None = Field(default=None, max_length=2000)
    voice_tone: str = Field(default="", max_length=200)
    voice_traits: list[Term] = Field(default_factory=list, max_length=20)
    audience: list[Term] = Field(default_factory=list, max_length=20)
    pain_points: list[Term] = Field(default_factory=list, max_length=20)
    words_to_use: list[Term] = Field(default_factory=list, max_length=100)
    words_to_avoid: list[Term] = Field(default_factory=list, max_length=100)
    claims_to_avoid: list[Term] = Field(default_factory=list, max_length=100)
    cta_style: str = Field(default="", max_length=300)
    emoji_policy: Literal["none", "light", "expressive"] = "light"
    hashtag_policy: str = Field(default="", max_length=300)
    notes: str = Field(default="", max_length=10_000)


class Photo(BaseModel):
    model_config = _REQUIRED

    n: int  # the post number ("caption 3")
    image_url: str
    label: str  # what the agent thinks it shows, or the owner's product name
    # Only the agent's guess (nobody was asked): shown unticked on the draft.
    suggested: bool = False


class Question(BaseModel):
    model_config = _REQUIRED

    id: str
    kind: Literal["voice", "products", "audience"]
    text: str
    hint: str
    photos: list[Photo]


class Dropped(BaseModel):
    field: str
    reason: str


class InstagramInfo(BaseModel):
    available: bool  # Instagram is set up on this server
    username: str | None  # the connected account, if any
    # How many posts it has (null: not known). More than `enough_posts`: the profile is
    # built from them and no questions are asked.
    posts: int | None = None
    enough_posts: int = 5
    # The account is connected but its saved login stopped working: offer "Reconnect".
    needs_reconnect: bool = False


class OnboardingRead(BaseModel):
    """Where onboarding is, and what it is waiting on (if anything)."""

    model_config = _REQUIRED

    status: Status
    run_id: uuid.UUID | None
    brand_id: uuid.UUID
    answers: OnboardingAnswers
    instagram: InstagramInfo
    questions: list[Question]  # status needs_input
    draft: DraftProfile | None  # status draft_ready
    evidence: dict[str, str]  # field -> where it came from
    dropped: list[Dropped]
    products: list[Photo]  # product photos to tick on the draft
    error: str | None


class ProductPick(BaseModel):
    n: int = Field(ge=1, le=50)
    name: str = Field(min_length=1, max_length=120)


class AnswersIn(BaseModel):
    """Replies to the follow-up questions (question id -> text)."""

    answers: dict[str, Annotated[str, Field(max_length=1500)]] = Field(
        default_factory=dict, max_length=3
    )
    products: list[ProductPick] = Field(default_factory=list, max_length=8)


class ConfirmIn(BaseModel):
    draft: DraftProfile
    products: list[ProductPick] = Field(default_factory=list, max_length=8)


class ProposalRead(BaseModel):
    model_config = _REQUIRED

    id: uuid.UUID
    source: Literal["document", "product_photo", "manual_edit"]
    source_ref: str | None
    field: str
    field_label: str
    current_value: Any
    proposed_value: Any
    evidence: str
    status: Literal["pending", "accepted", "dismissed"]
    created_at: datetime


class ProposalList(BaseModel):
    items: list[ProposalRead]
