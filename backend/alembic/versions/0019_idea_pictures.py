"""competitor insights: each post idea gets a look and an AI-drawn picture

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-09 23:30:00

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0019"
down_revision: Union[str, Sequence[str], None] = "0018"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "content_ideas",
        sa.Column(
            "look", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default="{}"
        ),
    )
    op.add_column("content_ideas", sa.Column("picture_key", sa.String(200), nullable=True))


def downgrade() -> None:
    op.drop_column("content_ideas", "picture_key")
    op.drop_column("content_ideas", "look")
