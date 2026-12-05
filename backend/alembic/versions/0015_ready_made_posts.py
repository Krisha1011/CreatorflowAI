"""competitor insights: ready-made posts on ideas, stored post pictures

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-05 14:00:00

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0015"
down_revision: Union[str, Sequence[str], None] = "0014"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("competitor_posts", sa.Column("thumb_key", sa.String(200), nullable=True))
    op.add_column(
        "content_ideas", sa.Column("rank", sa.Integer(), nullable=False, server_default="0")
    )
    op.add_column(
        "content_ideas",
        sa.Column("draft", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column("content_ideas", sa.Column("content_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "content_ideas_content_id_fkey",
        "content_ideas",
        "content_assets",
        ["content_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("content_ideas_content_id_fkey", "content_ideas", type_="foreignkey")
    op.drop_column("content_ideas", "content_id")
    op.drop_column("content_ideas", "draft")
    op.drop_column("content_ideas", "rank")
    op.drop_column("competitor_posts", "thumb_key")
