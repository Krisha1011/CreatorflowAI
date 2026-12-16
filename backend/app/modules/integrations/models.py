import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import Timestamps, UUIDPk, WorkspaceScoped


class SocialAccount(UUIDPk, Timestamps, WorkspaceScoped, Base):
    """A social account a workspace posts to (one per platform).

    The access token is encrypted at rest (integrations.crypto) and never leaves the
    server: not in API responses, logs or LLM prompts.
    """

    __tablename__ = "social_accounts"
    __table_args__ = (UniqueConstraint("workspace_id", "platform"),)

    platform: Mapped[str] = mapped_column(String(32))  # instagram
    external_id: Mapped[str] = mapped_column(String(64))  # the Instagram account id
    username: Mapped[str] = mapped_column(String(120))
    name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    picture_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Posts on the account when it was connected (onboarding asks nothing above 5).
    media_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    token_enc: Mapped[str] = mapped_column(Text)
    token_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Set when the saved login stops working (Meta refused it, or this server can't read
    # it): the account must be reconnected. None = working.
    problem: Mapped[str | None] = mapped_column(Text, nullable=True)
    # When the login was last checked with Meta (status reads re-check after a while).
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    connected_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
