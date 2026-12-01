import uuid
from typing import Any

from sqlalchemy import ForeignKey, Index, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import SoftDelete, Timestamps, UUIDPk, WorkspaceScoped


class Brand(UUIDPk, Timestamps, SoftDelete, WorkspaceScoped, Base):
    __tablename__ = "brands"
    __table_args__ = (Index("ix_brands_workspace_created", "workspace_id", "created_at"),)

    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")
    industry: Mapped[str | None] = mapped_column(String(120), nullable=True)
    website: Mapped[str | None] = mapped_column(String(500), nullable=True)
    primary_platform: Mapped[str] = mapped_column(String(32), default="instagram")
    # Visual identity (Phase 7): colours, font, logo placement, social handle.
    visual: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")


class BrandAsset(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """The brand's logo, or a real product photo the image model builds scenes around."""

    __tablename__ = "brand_assets"

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(16))  # logo | product
    name: Mapped[str] = mapped_column(String(120), default="")  # the product's name
    storage_key: Mapped[str] = mapped_column(String(300))
    thumb_key: Mapped[str] = mapped_column(String(300))
    mime_type: Mapped[str] = mapped_column(String(64))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    size_bytes: Mapped[int] = mapped_column(Integer)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class BrandGuidelines(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """Versioned: saving creates a new row; generations record the version they used."""

    __tablename__ = "brand_guidelines"
    __table_args__ = (UniqueConstraint("brand_id", "version"),)

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    version: Mapped[int] = mapped_column(Integer)
    voice: Mapped[dict[str, Any]] = mapped_column(JSONB)
    audience: Mapped[dict[str, Any]] = mapped_column(JSONB)
    words_to_use: Mapped[list[str]] = mapped_column(JSONB, default=list)
    words_to_avoid: Mapped[list[str]] = mapped_column(JSONB, default=list)
    claims_to_avoid: Mapped[list[str]] = mapped_column(JSONB, default=list)
    platforms: Mapped[list[str]] = mapped_column(JSONB, default=list)
    cta_style: Mapped[str] = mapped_column(String(300), default="")
    emoji_policy: Mapped[str] = mapped_column(String(16), default="light")
    hashtag_policy: Mapped[str] = mapped_column(String(300), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
