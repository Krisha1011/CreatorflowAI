"""competitor insights: reports, top posts and post ideas

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-05 10:00:00

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0014"
down_revision: Union[str, Sequence[str], None] = "0013"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _common() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("brand_id", sa.Uuid(), nullable=False),
    ]


def _fks() -> list[sa.ForeignKeyConstraint]:
    return [
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["brand_id"], ["brands.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    ]


def _jsonb(name: str, default: str) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        name, postgresql.JSONB(astext_type=sa.Text()), server_default=default, nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "competitor_reports",
        *_common(),
        sa.Column("competitor_id", sa.Uuid(), nullable=True),
        sa.Column("run_id", sa.Uuid(), nullable=True),
        sa.Column("username", sa.String(length=30), nullable=False),
        _jsonb("stats", "{}"),
        _jsonb("insights", "{}"),
        *_fks(),
        sa.ForeignKeyConstraint(["competitor_id"], ["competitors.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["run_id"], ["workflow_runs.id"], ondelete="SET NULL"),
    )
    op.create_table(
        "competitor_posts",
        *_common(),
        sa.Column("competitor_id", sa.Uuid(), nullable=False),
        sa.Column("media_id", sa.String(length=40), nullable=False),
        sa.Column("permalink", sa.String(length=300), nullable=False),
        sa.Column("caption", sa.Text(), nullable=False),
        sa.Column("format", sa.String(length=12), nullable=False),
        sa.Column("likes", sa.Integer(), nullable=True),
        sa.Column("comments", sa.Integer(), nullable=False),
        sa.Column("posted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("relative", sa.Float(), nullable=False),
        *_fks(),
        sa.ForeignKeyConstraint(["competitor_id"], ["competitors.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("competitor_id", "media_id"),
    )
    op.create_table(
        "content_ideas",
        *_common(),
        sa.Column("run_id", sa.Uuid(), nullable=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("format", sa.String(length=24), nullable=False),
        sa.Column("hook", sa.String(length=300), nullable=False),
        sa.Column("brief", sa.Text(), nullable=False),
        sa.Column("why", sa.Text(), nullable=False),
        _jsonb("evidence", "[]"),
        sa.Column("product_id", sa.Uuid(), nullable=True),
        sa.Column("product_name", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=12), nullable=False),
        *_fks(),
        sa.ForeignKeyConstraint(["run_id"], ["workflow_runs.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["product_id"], ["brand_assets.id"], ondelete="SET NULL"),
    )
    for table in ("competitor_reports", "competitor_posts", "content_ideas"):
        op.create_index(op.f(f"ix_{table}_brand_id"), table, ["brand_id"], unique=False)
        op.create_index(op.f(f"ix_{table}_workspace_id"), table, ["workspace_id"], unique=False)
    op.create_index(
        op.f("ix_competitor_posts_competitor_id"), "competitor_posts", ["competitor_id"]
    )
    op.create_index("ix_content_ideas_brand_status", "content_ideas", ["brand_id", "status"])


def downgrade() -> None:
    op.drop_table("content_ideas")
    op.drop_table("competitor_posts")
    op.drop_table("competitor_reports")
