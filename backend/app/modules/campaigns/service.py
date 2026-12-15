"""Campaigns: CRUD, real progress, and the "AI campaign outline" agent run."""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.errors import AppError
from app.modules.brands.service import get_brand
from app.modules.campaigns.models import Campaign
from app.modules.campaigns.schemas import (
    CampaignCreate,
    CampaignRead,
    CampaignStrategy,
    CampaignUpdate,
)
from app.modules.content.models import ContentAsset
from app.modules.content.service import set_status
from app.modules.notifications import service as notifications
from app.modules.workflows.models import WorkflowRun

if TYPE_CHECKING:
    from app.modules.workflows.schemas import CampaignRunIn

log = logging.getLogger(__name__)

APPROVED_OR_LATER = ("approved", "scheduled", "published")
AGENT_CHANNELS = ("instagram", "linkedin", "facebook")  # what the drafting agents support
GOAL_FOR = {
    "Brand awareness": "Brand awareness",
    "Engagement": "Engagement",
    "Lead generation": "Lead generation",
    "Sales / conversion": "Product promotion",
}
OBJECTIVE_FOR = {goal: objective for objective, goal in GOAL_FOR.items()}
BLOCKED = "_blocked"  # drafts with validation errors (can't be sent for review yet)
SENT_BACK = "_sent_back"  # drafts a reviewer sent back with a comment (all or just some)


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


async def get_campaign(session: AsyncSession, workspace_id: uuid.UUID, cid: uuid.UUID) -> Campaign:
    c = await session.scalar(
        select(Campaign).where(Campaign.id == cid, Campaign.workspace_id == workspace_id)
    )
    if not c:
        raise AppError(404, "not_found", "Campaign not found")
    return c


async def _counts(session: AsyncSession, ids: list[uuid.UUID]) -> dict[uuid.UUID, dict[str, int]]:
    if not ids:
        return {}
    rows = await session.execute(
        select(ContentAsset.campaign_id, ContentAsset.status, func.count())
        .where(ContentAsset.campaign_id.in_(ids), ContentAsset.deleted_at.is_(None))
        .group_by(ContentAsset.campaign_id, ContentAsset.status)
    )
    out: dict[uuid.UUID, dict[str, int]] = {}
    for cid, status, n in rows.all():
        if cid is not None:
            out.setdefault(cid, {})[status] = int(n)
    blocked = await session.execute(
        select(ContentAsset.campaign_id, func.count())
        .where(
            ContentAsset.campaign_id.in_(ids),
            ContentAsset.deleted_at.is_(None),
            ContentAsset.status == "draft",
            func.jsonb_array_length(ContentAsset.validation["errors"]) > 0,
        )
        .group_by(ContentAsset.campaign_id)
    )
    for cid, n in blocked.all():
        if cid is not None:
            out.setdefault(cid, {})[BLOCKED] = int(n)
    sent_back = await session.execute(
        select(ContentAsset.campaign_id, func.count())
        .where(
            ContentAsset.campaign_id.in_(ids),
            ContentAsset.deleted_at.is_(None),
            ContentAsset.status == "draft",
            ContentAsset.review_comment.is_not(None),
        )
        .group_by(ContentAsset.campaign_id)
    )
    for cid, n in sent_back.all():
        if cid is not None:
            out.setdefault(cid, {})[SENT_BACK] = int(n)
    return out


def _review_state(counts: dict[str, int]) -> str:
    """The campaign's place in review, from its posts. While some posts are still in
    review it is "in_review", even if the reviewer sent one or two back already."""
    if counts.get("in_review"):
        return "in_review"
    if counts.get("draft"):
        return "changes_requested" if counts.get(SENT_BACK) else "not_sent"
    if any(counts.get(s) for s in APPROVED_OR_LATER):
        return "approved"
    return "not_sent"


async def _runs(session: AsyncSession, ids: list[uuid.UUID | None]) -> dict[uuid.UUID, str]:
    wanted = [i for i in ids if i]
    if not wanted:
        return {}
    rows = await session.execute(
        select(WorkflowRun.id, WorkflowRun.status).where(WorkflowRun.id.in_(wanted))
    )
    return {rid: st for rid, st in rows.all()}


def _read(c: Campaign, counts: dict[str, int], run_status: str | None) -> CampaignRead:
    linked = sum(n for s, n in counts.items() if not s.startswith("_"))
    in_review = counts.get("in_review", 0)
    status = c.status
    if status in ("planning", "active") and in_review:
        status = "needs_review"
    return CampaignRead(
        id=c.id,
        brand_id=c.brand_id,
        name=c.name,
        objective=c.objective,
        audience_message=c.audience_message,
        start_date=c.start_date,
        end_date=c.end_date,
        channels=c.channels,
        status=status,
        planned_count=max(c.planned_count, linked),
        approved_count=sum(counts.get(s, 0) for s in APPROVED_OR_LATER),
        in_review_count=in_review,
        draft_count=counts.get("draft", 0),
        blocked_count=counts.get(BLOCKED, 0),
        sent_back_count=counts.get(SENT_BACK, 0),
        review_state=_review_state(counts),
        review_comment=c.review_comment,
        submitted_at=c.submitted_at,
        reviewed_at=c.reviewed_at,
        strategy=CampaignStrategy.model_validate(c.strategy) if c.strategy else None,
        run_id=c.run_id,
        run_status=run_status,
        created_at=c.created_at,
    )


async def to_read(session: AsyncSession, c: Campaign) -> CampaignRead:
    counts = await _counts(session, [c.id])
    runs = await _runs(session, [c.run_id])
    return _read(c, counts.get(c.id, {}), runs.get(c.run_id) if c.run_id else None)


async def list_campaigns(session: AsyncSession, workspace_id: uuid.UUID) -> list[CampaignRead]:
    rows = (
        await session.scalars(
            select(Campaign)
            .where(Campaign.workspace_id == workspace_id)
            .order_by(Campaign.start_date.desc(), Campaign.created_at.desc())
        )
    ).all()
    counts = await _counts(session, [c.id for c in rows])
    runs = await _runs(session, [c.run_id for c in rows])
    return [_read(c, counts.get(c.id, {}), runs.get(c.run_id) if c.run_id else None) for c in rows]


async def start_outline(
    session: AsyncSession,
    c: Campaign,
    user_id: uuid.UUID,
    posts: int,
    tone: str = "Friendly and engaging",
    use_documents: bool = True,
) -> WorkflowRun:
    """Strategy agent -> parallel drafts -> validation -> approval -> slot proposal."""
    from app.modules.workflows import service as workflows
    from app.modules.workflows.schemas import CampaignRunIn

    channels = [ch for ch in c.channels if ch in AGENT_CHANNELS] or ["instagram"]
    run = await workflows.create_run(
        session,
        c.workspace_id,
        user_id,
        CampaignRunIn(
            brand_id=c.brand_id,
            campaign_id=c.id,
            objective=f"{c.name}. {c.audience_message}"[:2000],
            channels=channels,
            posts=posts,
            goal=GOAL_FOR.get(c.objective, "Brand awareness"),
            tone=tone,
            use_documents=use_documents,
        ),
    )
    c.run_id = run.id
    c.planned_count = max(c.planned_count, posts)
    await session.commit()
    return run


async def create_campaign(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, data: CampaignCreate
) -> Campaign:
    await get_brand(session, workspace_id, data.brand_id)
    c = Campaign(
        workspace_id=workspace_id,
        brand_id=data.brand_id,
        name=data.name.strip(),
        objective=data.objective,
        audience_message=data.audience_message.strip(),
        start_date=data.start_date.astimezone(UTC),
        end_date=data.end_date.astimezone(UTC),
        channels=list(dict.fromkeys(data.channels)),
        status="planning",
        planned_count=data.posts if data.generate else 0,
        created_by=user_id,
    )
    session.add(c)
    await session.flush()
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="create",
        entity="campaign",
        entity_id=c.id,
        diff={"name": c.name, "generate": data.generate},
    )
    await session.commit()
    await session.refresh(c)
    if data.generate:
        await start_outline(session, c, user_id, data.posts, data.tone, data.use_documents)
        await session.refresh(c)
    return c


async def update_campaign(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    cid: uuid.UUID,
    data: CampaignUpdate,
) -> Campaign:
    c = await get_campaign(session, workspace_id, cid)
    changes: dict[str, Any] = data.model_dump(exclude_unset=True)
    for key, value in changes.items():
        if key in ("start_date", "end_date") and value is not None:
            value = value.astimezone(UTC)
        if key == "channels" and value is not None:
            value = list(dict.fromkeys(value))
        if isinstance(value, str):
            value = value.strip()
        setattr(c, key, value)
    if c.end_date < c.start_date:
        raise AppError(422, "validation_error", "End date must be on or after the start date")
    c.updated_at = datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="update",
        entity="campaign",
        entity_id=c.id,
        diff={k: str(v) for k, v in changes.items()},
    )
    await session.commit()
    await session.refresh(c)
    return c


async def create_for_run(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, data: "CampaignRunIn"
) -> Campaign:
    """A campaign run started from the AI Agents page gets its own campaign, so its posts
    are reviewed together like any other campaign. The caller commits."""
    now = datetime.now(UTC)
    first = data.objective.strip().splitlines()[0].strip()
    name = first if len(first) <= 100 else first[:99].rstrip() + "…"
    c = Campaign(
        workspace_id=workspace_id,
        brand_id=data.brand_id,
        name=name,
        objective=OBJECTIVE_FOR.get(data.goal, "Brand awareness"),
        audience_message=data.objective.strip(),
        start_date=now,
        end_date=now + timedelta(days=max(7, data.posts + 2)),
        channels=list(dict.fromkeys(data.channels)),
        status="planning",
        planned_count=data.posts,
        created_by=user_id,
    )
    session.add(c)
    await session.flush()
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="create",
        entity="campaign",
        entity_id=c.id,
        diff={"name": c.name, "from": "agent_run"},
    )
    return c


async def _posts(session: AsyncSession, c: Campaign, status: str) -> list[ContentAsset]:
    rows = await session.scalars(
        select(ContentAsset)
        .where(
            ContentAsset.workspace_id == c.workspace_id,
            ContentAsset.campaign_id == c.id,
            ContentAsset.deleted_at.is_(None),
            ContentAsset.status == status,
        )
        .order_by(ContentAsset.created_at)
    )
    return list(rows.all())


async def submit(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, cid: uuid.UUID
) -> Campaign:
    """Send every draft of the campaign for review as one package."""
    c = await get_campaign(session, workspace_id, cid)
    drafts = await _posts(session, c, "draft")
    if not drafts:
        raise AppError(409, "nothing_to_send", "This campaign has no drafts to send for review")
    blocked = [d.title for d in drafts if d.validation.get("errors")]
    if blocked:
        raise AppError(
            409,
            "validation_failed",
            f"Fix the validation errors in {_plural(len(blocked), 'post')} "
            "before sending the campaign for review",
            details={"posts": blocked},
        )
    note = f"sent for review with campaign “{c.name}”"
    for d in drafts:
        d.review_comment = None
        set_status(session, d, "in_review", actor_id=user_id, note=note)
    c.submitted_by, c.submitted_at = user_id, datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="submit",
        entity="campaign",
        entity_id=c.id,
        diff={"posts": len(drafts)},
    )
    await notifications.notify_reviewers(
        session,
        workspace_id=workspace_id,
        message=f"Campaign “{c.name}” ({_plural(len(drafts), 'post')}) needs review",
        link=f"/approvals/campaigns/{c.id}",
        skip=user_id,
    )
    await session.commit()
    await session.refresh(c)
    return c


async def decide(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    cid: uuid.UUID,
    action: str,
    comment: str | None,
) -> Campaign:
    """Approve the whole campaign, or send all of it back with one comment."""
    c = await get_campaign(session, workspace_id, cid)
    posts = await _posts(session, c, "in_review")
    if not posts:
        not_sent = bool(await _posts(session, c, "draft"))
        raise AppError(
            409,
            "invalid_transition",
            "This campaign hasn't been sent for review yet"
            if not_sent
            else "Nothing in this campaign is waiting for review",
        )
    note = (comment or "").strip() or None
    approve = action == "approve"
    if approve:
        blocked = [p.title for p in posts if p.validation.get("errors")]
        if blocked:
            raise AppError(
                409,
                "validation_failed",
                f"Fix the validation errors in {_plural(len(blocked), 'post')} before approving",
                details={"posts": blocked},
            )
    for p in posts:
        if approve:
            p.review_comment = None
            set_status(session, p, "approved", actor_id=user_id, note="approved with the campaign")
        else:
            p.review_comment = note
            if (p.brief or {}).get("ai_revision"):
                # A new request: the previous AI rewrite no longer answers it.
                p.brief = {k: v for k, v in p.brief.items() if k != "ai_revision"}
            set_status(session, p, "draft", actor_id=user_id, note=note)
    c.review_decision = "approved" if approve else "changes_requested"
    c.review_comment = note
    c.reviewed_by, c.reviewed_at = user_id, datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action=action,
        entity="campaign",
        entity_id=c.id,
        diff={"posts": len(posts), "comment": note},
    )
    # Posts the reviewer sent back one by one still wait for the editor after an approval.
    still_out = len(await _posts(session, c, "draft")) if approve else 0
    if approve and still_out:
        message = (
            f"{_plural(len(posts), 'post')} of campaign “{c.name}” approved; "
            f"{_plural(still_out, 'post')} still {'needs' if still_out == 1 else 'need'} your changes"
        )
    elif approve:
        message = (
            f"Campaign “{c.name}” was approved: {_plural(len(posts), 'post')} ready to schedule"
        )
    else:
        message = f"Changes requested on campaign “{c.name}”"
    notifications.notify(
        session,
        workspace_id=workspace_id,
        user_ids=[c.submitted_by or c.created_by],
        kind="campaign_review",
        message=message,
        link="/changes" if not approve or still_out else f"/campaigns/{c.id}",
        skip=user_id,
    )
    await session.commit()
    # The campaign's agent run may be paused on this decision: let it continue
    # (approved -> it proposes a schedule; sent back -> it ends).
    paused = (
        await session.scalars(
            select(WorkflowRun.id).where(
                WorkflowRun.workspace_id == workspace_id,
                WorkflowRun.status == "awaiting_approval",
                WorkflowRun.request["campaign_id"].astext == str(c.id),
            )
        )
    ).all()
    if paused:
        from app.modules.workflows import service as workflows

        for run_id in paused:
            try:
                await workflows.resume(session, workspace_id, user_id, run_id, action, note)
            except AppError:
                log.warning("could not resume a campaign run", extra={"run_id": str(run_id)})
    await session.refresh(c)
    return c
