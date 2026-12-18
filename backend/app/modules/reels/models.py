import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import SoftDelete, Timestamps, UUIDPk, WorkspaceScoped


class VideoProject(UUIDPk, Timestamps, SoftDelete, WorkspaceScoped, Base):
    """One reel being made in the Reel editor.

    `clips`: the uploaded videos [{id, name, key, size, preview_key, thumb_keys, ...info}];
    `edit`: the edit list (app.video.edit.EditList); `ai`: hooks, caption, hashtags, best
    moments and cover time (never a transcript). Subtitle lines, when the person asks for
    them, live in `edit` (edit.subtitles) so they can be fixed by hand. The finished MP4 and cover are attached
    to the content item (`content_id`) when the reel is made.
    """

    __tablename__ = "video_projects"

    brand_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("brands.id", ondelete="CASCADE"), index=True
    )
    content_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("content_assets.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(200), default="")
    # upload: made from the person's own clips; ai: made by the AI reel maker from a
    # description (its script, settings and progress are in `plan`, see app.ai.reel_maker).
    kind: Mapped[str] = mapped_column(
        String(8), default="upload", server_default="upload", index=True
    )
    plan: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    # Off: the AI writes from the brand profile only, without reading the uploaded files.
    use_documents: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    clips: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    # uploading -> preparing -> ready | failed (making the preview copies). AI reels:
    # draft (the script) -> building (scenes, voice) -> ready | draft again if it failed.
    status: Mapped[str] = mapped_column(String(16), default="uploading")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    edit: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    # waiting -> running -> done | failed
    ai_status: Mapped[str] = mapped_column(String(16), default="waiting")
    ai: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    ai_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    # idle -> running -> done | failed (making subtitles, when the person asks)
    subs_status: Mapped[str] = mapped_column(String(16), default="idle", server_default="idle")
    subs_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    # idle -> queued -> rendering -> done | failed
    render_status: Mapped[str] = mapped_column(String(16), default="idle")
    render_progress: Mapped[int] = mapped_column(Integer, default=0)
    render_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    output_key: Mapped[str | None] = mapped_column(String(300), nullable=True)
    cover_key: Mapped[str | None] = mapped_column(String(300), nullable=True)
    output_meta: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    # The uploaded background song {id, name, key, mime, size, duration}; how it plays
    # (on, start, volume, fades) is in `edit` (edit.music).
    music: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    # Recorded voiceovers [{id, name, key, mime, size, duration}] (always M4A); where each
    # plays is in `edit` (edit.voiceovers).
    voices: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default="[]")
    # When it was first made: a reel counts once against the monthly limit.
    first_rendered_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    rendered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Raw uploads are deleted a week after the reel is published (the MP4 stays).
    raw_deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
