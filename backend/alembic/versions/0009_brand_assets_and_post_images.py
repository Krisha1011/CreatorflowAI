"""brand assets (logo, product photos), brand visual identity, post images

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-01 15:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = '0009'
down_revision: Union[str, Sequence[str], None] = '0008'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'brands',
        sa.Column('visual', postgresql.JSONB(astext_type=sa.Text()), server_default='{}', nullable=False),
    )
    op.add_column(
        'content_assets',
        sa.Column('images', postgresql.JSONB(astext_type=sa.Text()), server_default='[]', nullable=False),
    )
    op.create_table(
        'brand_assets',
        sa.Column('brand_id', sa.Uuid(), nullable=False),
        sa.Column('kind', sa.String(length=16), nullable=False),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('storage_key', sa.String(length=300), nullable=False),
        sa.Column('thumb_key', sa.String(length=300), nullable=False),
        sa.Column('mime_type', sa.String(length=64), nullable=False),
        sa.Column('width', sa.Integer(), nullable=False),
        sa.Column('height', sa.Integer(), nullable=False),
        sa.Column('size_bytes', sa.Integer(), nullable=False),
        sa.Column('created_by', sa.Uuid(), nullable=True),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('workspace_id', sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(['brand_id'], ['brands.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['created_by'], ['users.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_brand_assets_brand_id', 'brand_assets', ['brand_id'])
    op.create_index('ix_brand_assets_workspace_id', 'brand_assets', ['workspace_id'])


def downgrade() -> None:
    op.drop_index('ix_brand_assets_workspace_id', table_name='brand_assets')
    op.drop_index('ix_brand_assets_brand_id', table_name='brand_assets')
    op.drop_table('brand_assets')
    op.drop_column('content_assets', 'images')
    op.drop_column('brands', 'visual')
