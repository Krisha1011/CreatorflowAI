"""Typed workflow state. Only plain JSON-able data: it is checkpointed to Postgres.

No tokens, API keys or secrets ever go in here; tools look things up server-side
from workspace_id / brand_id.
"""

from typing import Any, Literal, TypedDict

Intent = Literal[
    "single_post",
    "campaign",
    "revise",
    "onboarding",
    "brand_update",
    "competitor_discovery",
    "competitor_insights",
]
ApprovalStatus = Literal["none", "pending", "approved", "changes_requested"]


class Slot(TypedDict):
    """One post to write: where it goes and what it should say."""

    key: str
    format: str
    platform: str
    brief: str
    tone: str
    goal: str
    angle: str
    product_id: str | None  # the product photo for the image (Phase 7)


class Draft(TypedDict, total=False):
    key: str
    format: str
    platform: str
    request: dict[str, Any]  # the GenerateIn-shaped brief for this post
    payload: dict[str, Any]  # DraftPayload
    assumptions: list[str]
    sources_used: list[int]
    sources: list[dict[str, str]]  # [{chunk_id, label}]
    model: str
    validation: dict[str, Any]  # ValidationReport
    revisions: int
    content_id: str


class WorkflowState(TypedDict, total=False):
    run_id: str
    trace_id: str
    workspace_id: str
    user_id: str
    brand_id: str
    request: dict[str, Any]
    intent: Intent
    constraints: dict[str, Any]  # channels, formats, tone, goal, post count
    slots: list[Slot]
    brand_context: dict[str, Any]  # guideline version + retrieved passages
    strategy: dict[str, Any] | None
    drafts: list[Draft]
    visual_briefs: list[dict[str, Any]]
    schedule_proposal: list[dict[str, Any]]
    validation: dict[str, Any]  # per-draft error/warning counts
    approval_status: ApprovalStatus
    review_comment: str | None
    errors: list[dict[str, Any]]
    revision_count: int
    # revise intent: what the reviewer (and editor) asked to change, applied once.
    feedback: str | None
    feedback_done: bool


class Post(TypedDict):
    """One recent Instagram post, read for onboarding (never stored after the run)."""

    n: int  # "caption 3" in the evidence means n == 3
    caption: str
    media_type: str
    image_url: str | None
    timestamp: str | None


class OnboardingState(TypedDict, total=False):
    """The onboarding agent's state. JSON only, no tokens: the Instagram token is read
    server-side by the tool that needs it. The checkpoint is deleted when the run ends,
    so the feed it read isn't kept."""

    run_id: str
    trace_id: str
    workspace_id: str
    user_id: str
    brand_id: str
    intent: Intent
    answers: dict[str, Any]  # kind, about, goal, website (any may be empty)
    has_instagram: bool
    instagram: dict[str, Any] | None  # username, name, bio, website, picture_url, colors
    posts: list[Post]
    website: dict[str, Any] | None  # url, text, name_hint, logo_url, colors
    flagged: list[dict[str, str]]  # text left out as possible prompt injection
    photos: dict[str, Any] | None  # style, subjects, colors, products [{n, label}]
    questions: list[dict[str, Any]]
    followups: dict[str, str]  # question id -> the owner's answer
    product_posts: list[dict[str, Any]]  # [{n, name}] photos the owner sells
    draft: dict[str, Any]
    evidence: dict[str, str]  # field -> where it came from
    dropped: list[dict[str, str]]  # fields check_draft removed, and why
    saved: bool


class BrandUpdateState(TypedDict, total=False):
    """A brand_update run: compare new material with the guidelines, store proposals."""

    run_id: str
    trace_id: str
    workspace_id: str
    user_id: str
    brand_id: str
    intent: Intent
    request: dict[str, Any]  # source, source_ref, document_id / asset_id / changes


class CompetitorState(TypedDict, total=False):
    """A competitor_discovery run. Accounts hold their last posts while the run is going;
    the checkpoint is deleted when it ends, so only the stored numbers remain."""

    run_id: str
    trace_id: str
    workspace_id: str
    user_id: str
    brand_id: str
    intent: Intent
    request: dict[str, Any]  # market
    market: str
    profile: str  # our brand in a few lines (what posts are compared with)
    own: dict[str, Any]  # username, followers, mentions
    owner_names: list[dict[str, str]]  # [{username} or {website}] the owner gave
    tracked: list[str]  # usernames already followed (for the snowball)
    skip: list[str]  # keys never to suggest again (dismissed) and our own account
    groups: list[dict[str, Any]]  # one per brand: name, website, usernames, why, source
    search: str  # "google", "model" or "" (how candidates were found)
    accounts: dict[str, Any]  # username -> account read from Meta (or None)
    picked: list[dict[str, Any]]  # one account per brand: {username, why, source}


class InsightState(TypedDict, total=False):
    """A competitor_insights run. Accounts hold their last 25 posts while the run is going;
    the checkpoint is deleted when it ends, so only the stored report, top posts and ideas
    remain."""

    run_id: str
    trace_id: str
    workspace_id: str
    user_id: str
    brand_id: str
    intent: Intent
    request: dict[str, Any]
    profile: str  # our brand in a few lines
    voice: str  # how we sound
    brand_voice: str  # our voice rules, for every word written for our customers
    avoid: list[str]  # words our brand never uses
    emoji: str  # our emoji rule: none, light or expressive
    own: str  # our Instagram username
    competitors: list[dict[str, Any]]  # followed: {id, username, name}
    products: list[dict[str, Any]]  # ours: {id, name}
    timezone: str
    market: str  # where we compare ("India"; "" = the whole world)
    accounts: dict[str, Any]  # username -> profile and last 25 posts (ours included)
    stats: dict[str, Any]  # username -> measured numbers
    gaps: list[dict[str, Any]]  # from the numbers: {text, usernames}
    insights: dict[str, Any]  # username -> themes, hooks, tone, offers, visual style
    thumbs: dict[str, str]  # media id -> our stored copy of the post's picture
    moves: list[dict[str, Any]]  # signings, sponsorships, launches... with sources
    search_html: str  # Google's search suggestions, shown when a move came from its news
    ideas: list[dict[str, Any]]  # the best ones carry a ready-made post ("draft")
    theme_gaps: list[dict[str, Any]]  # from the model: {text, usernames}
    rewrites: dict[str, Any]  # username -> a better way to write ours, per newest post
