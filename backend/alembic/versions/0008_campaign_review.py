"""campaign review: a campaign is sent for review and decided as one package

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-01 11:30:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '0008'
down_revision: Union[str, Sequence[str], None] = '0007'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('campaigns', sa.Column('submitted_by', sa.Uuid(), nullable=True))
    op.add_column(
        'campaigns', sa.Column('submitted_at', sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column('campaigns', sa.Column('review_decision', sa.String(length=24), nullable=True))
    op.add_column('campaigns', sa.Column('review_comment', sa.Text(), nullable=True))
    op.add_column('campaigns', sa.Column('reviewed_by', sa.Uuid(), nullable=True))
    op.add_column(
        'campaigns', sa.Column('reviewed_at', sa.DateTime(timezone=True), nullable=True)
    )
    op.create_foreign_key(
        'fk_campaigns_submitted_by_users', 'campaigns', 'users', ['submitted_by'], ['id'],
        ondelete='SET NULL',
    )
    op.create_foreign_key(
        'fk_campaigns_reviewed_by_users', 'campaigns', 'users', ['reviewed_by'], ['id'],
        ondelete='SET NULL',
    )


def downgrade() -> None:
    op.drop_constraint('fk_campaigns_reviewed_by_users', 'campaigns', type_='foreignkey')
    op.drop_constraint('fk_campaigns_submitted_by_users', 'campaigns', type_='foreignkey')
    for col in (
        'reviewed_at', 'reviewed_by', 'review_comment', 'review_decision',
        'submitted_at', 'submitted_by',
    ):
        op.drop_column('campaigns', col)
