import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator

# CreatorFlow is for Instagram only.
Platform = Literal["instagram"]
HexColor = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
LogoPosition = Literal["top-left", "top-right", "bottom-left", "bottom-right"]


class BrandVisual(BaseModel):
    """How the brand looks on images: used when the app places the logo and writes
    carousel text, and in the platform preview."""

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    colors: list[HexColor] = Field(default_factory=list, max_length=4)
    font: Literal["Aileron"] = "Aileron"  # bundled with the app; more fonts later
    logo_position: LogoPosition = "bottom-right"
    logo_size: int = Field(default=14, ge=6, le=30)  # % of the image width
    handle: str = Field(default="", max_length=60)  # e.g. @crafty_k, shown in previews


class BrandBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    industry: str | None = Field(default=None, max_length=120)
    website: HttpUrl | None = None
    primary_platform: Platform = "instagram"

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Name is required")
        return v

    @field_validator("website", mode="before")
    @classmethod
    def blank_website(cls, v: object) -> object:
        return None if isinstance(v, str) and not v.strip() else v


class BrandCreate(BrandBase):
    pass


class BrandUpdate(BaseModel):
    """Partial update: only fields that are sent change."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    industry: str | None = Field(default=None, max_length=120)
    website: HttpUrl | None = None
    primary_platform: Platform | None = None
    visual: BrandVisual | None = None

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str | None) -> str | None:
        if v is not None and not v.strip():
            raise ValueError("Name is required")
        return v.strip() if v else v

    @field_validator("website", mode="before")
    @classmethod
    def blank_website(cls, v: object) -> object:
        return None if isinstance(v, str) and not v.strip() else v


class BrandRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    name: str
    description: str
    industry: str | None
    website: str | None
    primary_platform: Platform
    visual: BrandVisual
    created_at: datetime
    updated_at: datetime

    @field_validator("visual", mode="before")
    @classmethod
    def default_visual(cls, v: object) -> object:
        return v or {}


class Voice(BaseModel):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    tone: str = Field(default="", max_length=200)
    traits: list[str] = Field(default_factory=list, max_length=20)


class Audience(BaseModel):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    segments: list[str] = Field(default_factory=list, max_length=20)
    pain_points: list[str] = Field(default_factory=list, max_length=20)


TermList = list[str]


class GuidelinesIn(BaseModel):
    voice: Voice = Field(default_factory=Voice)
    audience: Audience = Field(default_factory=Audience)
    words_to_use: TermList = Field(default_factory=list, max_length=100)
    words_to_avoid: TermList = Field(default_factory=list, max_length=100)
    claims_to_avoid: TermList = Field(default_factory=list, max_length=100)
    platforms: list[Platform] = Field(default_factory=list)
    cta_style: str = Field(default="", max_length=300)
    emoji_policy: Literal["none", "light", "expressive"] = "light"
    hashtag_policy: str = Field(default="", max_length=300)
    notes: str = Field(default="", max_length=10_000)

    @field_validator("words_to_use", "words_to_avoid", "claims_to_avoid")
    @classmethod
    def clean_terms(cls, v: list[str]) -> list[str]:
        seen: list[str] = []
        for t in (x.strip() for x in v):
            if t and len(t) <= 200 and t.lower() not in (s.lower() for s in seen):
                seen.append(t)
        return seen


class GuidelinesRead(GuidelinesIn):
    # Response fields always present -> required in the OpenAPI schema / generated TS types.
    model_config = ConfigDict(
        from_attributes=True, json_schema_serialization_defaults_required=True
    )

    id: uuid.UUID
    brand_id: uuid.UUID
    version: int
    created_at: datetime


class AutofillIn(BaseModel):
    """Where to look. Any mix; at least one."""

    website: str | None = Field(default=None, max_length=300)
    use_instagram: bool = False
    about: str | None = Field(default=None, max_length=2000)


class BrandSuggestion(BaseModel):
    """What the AI found. Nothing is saved until the owner confirms it."""

    name: str
    description: str
    industry: str | None
    website: str | None
    audience: list[str]
    voice: str
    emoji_policy: Literal["none", "light", "expressive"]
    words_to_use: list[str]
    words_to_avoid: list[str]
    hashtag_policy: str
    cta_style: str
    colors: list[str]
    logo_url: str | None
    # A small PNG of the logo (data: URL) to show on the confirm screen.
    logo_preview: str | None
    sources: list[str]


class LogoFromUrl(BaseModel):
    url: str = Field(max_length=2000)
