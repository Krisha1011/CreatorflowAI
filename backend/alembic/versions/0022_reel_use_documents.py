"""reels: remember the "Use my brand documents" switch per reel

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-15 20:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0022"
down_revision: str | Sequence[str] | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "video_projects",
        sa.Column("use_documents", sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    op.drop_column("video_projects", "use_documents")
