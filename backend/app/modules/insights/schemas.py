"""Overview, analytics and usage: real counts from this workspace's own data.

No engagement numbers (reach, likes, saves) exist yet: publishing is simulated, so
nothing is measured on Instagram or LinkedIn. These schemas carry only what the app
itself knows.
"""

from datetime import date

from pydantic import BaseModel, ConfigDict, Field

from app.modules.brands.schemas import Platform
from app.modules.content.schemas import ContentRead

_REQUIRED = ConfigDict(json_schema_serialization_defaults_required=True)


class ChannelActivity(BaseModel):
    model_config = _REQUIRED

    platform: Platform
    in_progress: int  # draft, in review or approved
    scheduled: int
    published: int


class DashboardRead(BaseModel):
    model_config = _REQUIRED

    period_days: int
    content_created: int
    content_created_change_pct: float | None  # vs the previous period; None if it had 0
    published: int
    published_change_pct: float | None
    scheduled: int
    scheduled_channels: int
    active_campaigns: int
    campaigns_need_review: int
    upcoming: list[ContentRead]
    channels: list[ChannelActivity]


class Kpi(BaseModel):
    model_config = _REQUIRED

    key: str
    label: str
    value: float | None  # None: nothing to measure in this period
    change_pct: float | None
    unit: str | None = None


class DayActivity(BaseModel):
    model_config = _REQUIRED

    date: date
    created: int
    published: int


class FormatActivity(BaseModel):
    model_config = _REQUIRED

    format: str
    created: int
    published: int


class PlatformActivity(BaseModel):
    model_config = _REQUIRED

    platform: Platform
    created: int
    published: int


class StatusCount(BaseModel):
    model_config = _REQUIRED

    status: str
    count: int


class AiUsage(BaseModel):
    model_config = _REQUIRED

    llm_calls: int  # text calls (drafting, checks, revisions)
    tokens: int
    images: int  # images generated
    # Costs are None for anyone but the owner.
    cost_usd: float | None  # text and images
    text_cost_usd: float | None  # the text model (writing, checks, revisions)
    image_cost_usd: float | None  # the image model
    text_model: str
    image_model: str
    agent_runs: int


class AnalyticsRead(BaseModel):
    model_config = _REQUIRED

    period_days: int
    kpis: list[Kpi]
    timeseries: list[DayActivity]
    by_format: list[FormatActivity]
    by_channel: list[PlatformActivity]
    pipeline: list[StatusCount]  # every post now, by status
    ai: AiUsage
    recent_published: list[ContentRead]


class UsageRead(BaseModel):
    model_config = _REQUIRED

    period: str  # e.g. "December 2026"
    generations: int  # AI-written drafts and rewrites this month
    llm_calls: int
    tokens: int
    cost_usd: float
    budget_usd: float
    images_generated: int
    image_limit: int  # per month; the owner can change it
    reels_made: int = 0  # reels made this month (each counts once)
    reel_limit: int = 20  # per month; the owner can change it


class ImageLimitIn(BaseModel):
    limit: int = Field(ge=0, le=1000)


class ReelLimitIn(BaseModel):
    limit: int = Field(ge=0, le=500)
