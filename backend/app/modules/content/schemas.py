import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator

from app.core.signing import signed_url
from app.modules.brands.schemas import Platform
from app.modules.media.schemas import PostImage

ContentFormat = Literal[
    "social_caption",
    "carousel_outline",
    "linkedin_post",
    "video_script",
    "blog_outline",
    "campaign_ideas",
    "reel",
]
# ADR 0001: the MVP generates these three; the rest are Stretch.
MVP_FORMATS: tuple[str, ...] = ("social_caption", "carousel_outline", "linkedin_post")
ContentStatus = Literal["draft", "in_review", "approved", "scheduled", "published", "failed"]

_REQUIRED = ConfigDict(json_schema_serialization_defaults_required=True)


class Slide(BaseModel):
    model_config = _REQUIRED

    heading: str = Field(default="", max_length=200)
    text: str = Field(default="", max_length=1000)
    visual_note: str = Field(default="", max_length=500)


class DraftPayload(BaseModel):
    """One shape for every MVP format; carousels add `slides`."""

    model_config = _REQUIRED

    hook: str = Field(default="", max_length=500)
    body: str = Field(default="", max_length=10_000)
    cta: str = Field(default="", max_length=500)
    hashtags: list[str] = Field(default_factory=list, max_length=60)
    visual_brief: str = Field(default="", max_length=2000)
    alt_text: str | None = Field(default=None, max_length=1000)
    slides: list[Slide] | None = Field(default=None, max_length=30)

    @field_validator("hashtags")
    @classmethod
    def normalise_tags(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for t in (x.strip() for x in v):
            if not t:
                continue
            tag = t if t.startswith("#") else f"#{t}"
            tag = tag.replace(" ", "")
            if tag.lower() not in (o.lower() for o in out):
                out.append(tag)
        return out


class ValidationIssue(BaseModel):
    model_config = _REQUIRED

    code: str
    message: str
    field: str | None = None


class ValidationReport(BaseModel):
    model_config = _REQUIRED

    errors: list[ValidationIssue] = Field(default_factory=list)  # block review
    warnings: list[ValidationIssue] = Field(default_factory=list)  # shown to the user
    voice_score: float | None = None  # LLM-judge score (Stretch); null until then


class SourceRef(BaseModel):
    chunk_id: str
    label: str


class ContentVersionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    version: int
    payload: DraftPayload
    edited_by_user: bool
    author: str
    model: str | None
    prompt_version: str | None
    guideline_version: int | None
    created_at: datetime


class AIRevision(BaseModel):
    """The AI rewrote this draft from a reviewer's request; the editor still checks it."""

    run_id: uuid.UUID
    version: int
    feedback: str
    at: datetime


class ReelMedia(BaseModel):
    """A reel's finished video and cover (made in the Reel editor)."""

    project_id: uuid.UUID
    version: int = 1
    duration: float | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def video_url(self) -> str:
        return signed_url(f"/api/v1/media/reels/{self.project_id}/output-{self.version}")

    @computed_field  # type: ignore[prop-decorator]
    @property
    def cover_url(self) -> str:
        return signed_url(f"/api/v1/media/reels/{self.project_id}/cover-{self.version}")


class ContentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    brand_id: uuid.UUID
    campaign_id: uuid.UUID | None
    title: str
    format: ContentFormat
    platform: Platform
    status: ContentStatus
    scheduled_at: datetime | None
    published_url: str | None
    published_at: datetime | None
    publish_error: str | None
    current: DraftPayload
    validation: ValidationReport
    sources: list[SourceRef]
    review_comment: str | None
    ai_revision: AIRevision | None = None
    # Phase 7: the post's finished images (slot 0 = post image or slide 1).
    images: list[PostImage] = Field(default_factory=list)
    image_error: str | None = None
    image_pending: bool = False
    # Reels: the finished video (None for other formats, or before it is made).
    reel: ReelMedia | None = None
    updated_at: datetime
    created_at: datetime


class ContentDetail(ContentRead):
    versions: list[ContentVersionRead]


class ContentList(BaseModel):
    items: list[ContentRead]
    next_cursor: str | None = None


class GenerateIn(BaseModel):
    brand_id: uuid.UUID
    brief: str = Field(min_length=10, max_length=2000)
    format: ContentFormat
    platform: Platform
    tone: str = Field(default="Friendly and engaging", max_length=60)
    goal: str = Field(default="Engagement", max_length=60)
    # Phase 7: the product photo to build the image around (else matched by name).
    product_id: uuid.UUID | None = None
    # Off: this post is written from the brand profile only, without the uploaded documents.
    use_documents: bool = True


class JobRef(BaseModel):
    job_id: uuid.UUID
    run_id: uuid.UUID  # the agent workflow run (same id as job_id)


class ContentPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    payload: DraftPayload | None = None


ImageMode = Literal["new", "edit"]


class RegenerateImagesIn(BaseModel):
    """Remake every image of the post, or only one carousel slide's (0-based).

    `feedback` says what should change ("darker background, add marigolds"). `mode`
    "new" makes a fresh scene with the notes; "edit" keeps the current image and changes
    only what the notes ask (it needs notes)."""

    slot: int | None = Field(default=None, ge=0, le=9)
    feedback: str | None = Field(default=None, max_length=300)
    mode: ImageMode = "new"

    @field_validator("feedback")
    @classmethod
    def _tidy(cls, v: str | None) -> str | None:
        v = " ".join((v or "").split())
        return v or None

    @model_validator(mode="after")
    def _edit_needs_notes(self) -> "RegenerateImagesIn":
        if self.mode == "edit" and not self.feedback:
            raise ValueError("Write what should change in the image")
        return self


class ReviseIn(BaseModel):
    """Optional extra instruction from the editor, added to the reviewer's request."""

    note: str | None = Field(default=None, max_length=1000)


class ReviewIn(BaseModel):
    comment: str | None = Field(default=None, max_length=2000)


class MarkPostedIn(BaseModel):
    """Hand-off: the post was shared from a phone. `url` = its link, if pasted."""

    url: str | None = Field(default=None, max_length=500)

    @field_validator("url")
    @classmethod
    def _https_link(cls, v: str | None) -> str | None:
        v = (v or "").strip()
        if not v:
            return None
        if not v.startswith("https://") or any(c.isspace() for c in v):
            raise ValueError("Paste the post's link, starting with https://")
        return v
