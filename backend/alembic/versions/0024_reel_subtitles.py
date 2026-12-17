"""reels: the state of making subtitles for a reel

Revision ID: 0024
Revises: 0023
Create Date: 2026-12-17 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0024"
down_revision: str | Sequence[str] | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "video_projects",
        sa.Column("subs_status", sa.String(16), nullable=False, server_default="idle"),
    )
    op.add_column("video_projects", sa.Column("subs_error", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("video_projects", "subs_error")
    op.drop_column("video_projects", "subs_status")
