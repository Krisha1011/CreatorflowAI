import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator

Platform = Literal["instagram", "linkedin", "youtube", "facebook"]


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
    created_at: datetime
    updated_at: datetime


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
