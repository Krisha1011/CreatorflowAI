"""competitors: keep our own copy of each profile picture (Instagram's links expire)

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-15 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0020"
down_revision: str | Sequence[str] | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("competitors", sa.Column("picture_key", sa.String(200), nullable=True))


def downgrade() -> None:
    op.drop_column("competitors", "picture_key")
