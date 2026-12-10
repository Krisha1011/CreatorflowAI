"""competitor insights: each post idea says how it fits our brand

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-09 22:00:00

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0018"
down_revision: Union[str, Sequence[str], None] = "0017"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "content_ideas", sa.Column("fits_brand", sa.Text(), nullable=False, server_default="")
    )


def downgrade() -> None:
    op.drop_column("content_ideas", "fits_brand")
