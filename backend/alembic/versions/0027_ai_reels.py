"""reels: AI reels made from a description (kind + plan)

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-18 21:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0027"
down_revision: str | Sequence[str] | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "video_projects",
        sa.Column("kind", sa.String(length=8), nullable=False, server_default="upload"),
    )
    op.add_column(
        "video_projects",
        sa.Column("plan", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.create_index("ix_video_projects_kind", "video_projects", ["kind"])


def downgrade() -> None:
    op.drop_index("ix_video_projects_kind", table_name="video_projects")
    op.drop_column("video_projects", "plan")
    op.drop_column("video_projects", "kind")
