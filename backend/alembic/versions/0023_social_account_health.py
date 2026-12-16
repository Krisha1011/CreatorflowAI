"""social accounts: remember when a saved login stops working

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-16 10:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0023"
down_revision: str | Sequence[str] | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("social_accounts", sa.Column("problem", sa.Text(), nullable=True))
    op.add_column(
        "social_accounts", sa.Column("checked_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("social_accounts", "checked_at")
    op.drop_column("social_accounts", "problem")
