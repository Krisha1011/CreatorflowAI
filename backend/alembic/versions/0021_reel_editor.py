"""reels: the Reel editor's projects (clips, edit list, AI suggestions, render status)

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-15 18:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0021"
down_revision: str | Sequence[str] | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JSON = postgresql.JSONB(astext_type=sa.Text())


def upgrade() -> None:
    op.create_table(
        "video_projects",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("brand_id", sa.Uuid(), nullable=False),
        sa.Column("content_id", sa.Uuid(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("title", sa.String(200), nullable=False, server_default=""),
        sa.Column("clips", JSON, nullable=False, server_default="[]"),
        sa.Column("status", sa.String(16), nullable=False, server_default="uploading"),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("edit", JSON, nullable=False, server_default="{}"),
        sa.Column("ai_status", sa.String(16), nullable=False, server_default="waiting"),
        sa.Column("ai", JSON, nullable=False, server_default="{}"),
        sa.Column("ai_error", sa.Text(), nullable=True),
        sa.Column("render_status", sa.String(16), nullable=False, server_default="idle"),
        sa.Column("render_progress", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("render_error", sa.Text(), nullable=True),
        sa.Column("output_key", sa.String(300), nullable=True),
        sa.Column("cover_key", sa.String(300), nullable=True),
        sa.Column("output_meta", JSON, nullable=False, server_default="{}"),
        sa.Column("first_rendered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("rendered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("raw_deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["brand_id"], ["brands.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["content_id"], ["content_assets.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_video_projects_workspace_id", "video_projects", ["workspace_id"])
    op.create_index("ix_video_projects_brand_id", "video_projects", ["brand_id"])
    op.create_index("ix_video_projects_content_id", "video_projects", ["content_id"])
    op.create_index(
        "ix_video_projects_first_rendered_at", "video_projects", ["first_rendered_at"]
    )


def downgrade() -> None:
    op.drop_table("video_projects")
