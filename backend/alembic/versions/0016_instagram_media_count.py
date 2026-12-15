"""onboarding: how many posts the connected Instagram account has

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-07 12:00:00

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0016"
down_revision: Union[str, Sequence[str], None] = "0015"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("social_accounts", sa.Column("media_count", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("social_accounts", "media_count")
