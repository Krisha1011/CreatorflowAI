import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field, model_validator

from app.core.signing import signed_url

_REQUIRED = ConfigDict(from_attributes=True, json_schema_serialization_defaults_required=True)
API = "/api/v1"

AssetKind = Literal["logo", "product"]


class BrandAssetRead(BaseModel):
    model_config = _REQUIRED

    id: uuid.UUID
    brand_id: uuid.UUID
    kind: AssetKind
    name: str
    mime_type: str
    width: int
    height: int
    size_bytes: int
    created_at: datetime

    @computed_field  # type: ignore[prop-decorator]
    @property
    def url(self) -> str:
        return signed_url(f"{API}/media/brand-assets/{self.id}/full")

    @computed_field  # type: ignore[prop-decorator]
    @property
    def thumb_url(self) -> str:
        return signed_url(f"{API}/media/brand-assets/{self.id}/thumb")


class BrandAssetList(BaseModel):
    items: list[BrandAssetRead]


class BrandAssetPatch(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class PreviousImage(BaseModel):
    """An earlier version of a post image, kept so it can be brought back."""

    model_config = _REQUIRED

    id: str
    content_id: str
    feedback: str | None = None
    created_at: datetime

    @computed_field  # type: ignore[prop-decorator]
    @property
    def url(self) -> str:
        return signed_url(f"{API}/media/posts/{self.content_id}/{self.id}")


class PostImage(BaseModel):
    """One image of a post: slot 0 is the post image (or the first carousel slide)."""

    model_config = _REQUIRED

    id: str
    content_id: str
    slot: int
    width: int
    height: int
    source: Literal["ai_generated"] = "ai_generated"
    model: str = ""
    product_id: str | None = None
    # The team's notes this image was made from (Regenerate with notes), if any.
    feedback: str | None = None
    # Earlier versions of this slot, newest first (up to MAX_PREVIOUS).
    previous: list[PreviousImage] = Field(default_factory=list)
    created_at: datetime
    # Whether "Change this image" works: it needs the copy saved before logo and slide
    # text (`raw_key`), which only images made since that copy existed have.
    editable: bool = False

    @model_validator(mode="before")
    @classmethod
    def _editable(cls, data: Any) -> Any:
        if isinstance(data, dict) and "raw_key" in data:
            data = {**data, "editable": bool(data["raw_key"])}
        return data

    @computed_field  # type: ignore[prop-decorator]
    @property
    def url(self) -> str:
        return signed_url(f"{API}/media/posts/{self.content_id}/{self.id}")
