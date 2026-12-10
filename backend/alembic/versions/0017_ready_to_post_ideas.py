"""competitor insights: post ideas ready to post (what to show, words, hashtags)

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-09 12:00:00

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0017"
down_revision: Union[str, Sequence[str], None] = "0016"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "content_ideas",
        sa.Column(
            "shots",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default="[]",
        ),
    )
    op.add_column(
        "content_ideas", sa.Column("caption", sa.Text(), nullable=False, server_default="")
    )
    op.add_column(
        "content_ideas",
        sa.Column(
            "hashtags",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default="[]",
        ),
    )


def downgrade() -> None:
    op.drop_column("content_ideas", "hashtags")
    op.drop_column("content_ideas", "caption")
    op.drop_column("content_ideas", "shots")
