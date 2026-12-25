"""Instagram only: move stored values off the platforms and formats that were removed

Revision ID: 0028
Revises: 0027
Create Date: 2026-12-25 18:00:00

"""

from collections.abc import Sequence

from alembic import op

revision: str = "0028"
down_revision: str | Sequence[str] | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KEPT_FORMATS = "('social_caption', 'carousel_outline', 'reel')"


def upgrade() -> None:
    op.execute("UPDATE brands SET primary_platform = 'instagram' WHERE primary_platform <> 'instagram'")
    op.execute(
        "UPDATE brand_guidelines SET platforms = '[\"instagram\"]'::jsonb"
        " WHERE platforms <> '[]'::jsonb AND platforms <> '[\"instagram\"]'::jsonb"
    )
    op.execute(
        "UPDATE campaigns SET channels = '[\"instagram\"]'::jsonb"
        " WHERE channels <> '[\"instagram\"]'::jsonb"
    )
    # Posts that went out elsewhere keep their text and dates; only the label changes.
    op.execute("UPDATE content_assets SET platform = 'instagram' WHERE platform <> 'instagram'")
    op.execute(
        f"UPDATE content_assets SET format = 'social_caption' WHERE format NOT IN {KEPT_FORMATS}"
    )


def downgrade() -> None:
    pass  # the old labels aren't kept
