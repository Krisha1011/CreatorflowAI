"""Brand change proposals: the agent suggests, the owner decides.

A proposal keeps the value it was made against (`current_value`) and the value it
suggests. Accepting applies it to the latest profile: list fields gain only the new
items, so an edit made in between is never thrown away.
"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.errors import AppError
from app.modules.brands.models import Brand
from app.modules.brands.schemas import BrandUpdate, GuidelinesIn, GuidelinesRead
from app.modules.brands.service import get_brand, latest_guidelines, save_guidelines, update_brand
from app.modules.jobs import service as jobs
from app.modules.onboarding.models import BrandProposal
from app.modules.workflows.models import WorkflowRun

FIELD_LABEL = {
    "description": "What you sell",
    "industry": "Industry",
    "audience_segments": "Who it's for",
    "pain_points": "What your customers struggle with",
    "voice_tone": "Brand voice",
    "voice_traits": "Voice traits",
    "words_to_use": "Words to use",
    "words_to_avoid": "Words to avoid",
    "claims_to_avoid": "Claims to avoid",
    "cta_style": "Call to action",
    "hashtag_policy": "Hashtags",
    "emoji_policy": "Emoji",
    "notes": "Anything else the AI should know",
}
LIST_FIELDS = {
    "audience_segments",
    "pain_points",
    "voice_traits",
    "words_to_use",
    "words_to_avoid",
    "claims_to_avoid",
}
BRAND_FIELDS = {"description", "industry"}
EMOJI = ("none", "light", "expressive")
MAX_PER_RUN = 5


def current_values(brand: Brand, g: GuidelinesRead) -> dict[str, Any]:
    return {
        "description": brand.description or "",
        "industry": brand.industry or "",
        "audience_segments": list(g.audience.segments),
        "pain_points": list(g.audience.pain_points),
        "voice_tone": g.voice.tone,
        "voice_traits": list(g.voice.traits),
        "words_to_use": list(g.words_to_use),
        "words_to_avoid": list(g.words_to_avoid),
        "claims_to_avoid": list(g.claims_to_avoid),
        "cta_style": g.cta_style,
        "hashtag_policy": g.hashtag_policy,
        "emoji_policy": g.emoji_policy,
        "notes": g.notes,
    }


def _has(items: list[str], x: str) -> bool:
    return any(i.lower() == x.lower() for i in items)


def normalize(raw: list[dict[str, Any]], brand: Brand, g: GuidelinesRead) -> list[dict[str, Any]]:
    """The model's suggestions as {field, current_value, proposed_value, evidence}.
    Unknown fields, no-ops and duplicates are dropped."""
    now = current_values(brand, g)
    out: list[dict[str, Any]] = []
    for p in raw:
        field = str(p.get("field") or "")
        value = str(p.get("value") or "").strip()
        if field not in FIELD_LABEL or not value:
            continue
        cur = now[field]
        if field in LIST_FIELDS:
            if _has(cur, value[:80]):
                continue
            proposed: Any = [*cur, value[:80]]
        elif field == "emoji_policy":
            if value not in EMOJI or value == cur:
                continue
            proposed = value
        elif field == "notes" and p.get("action") != "replace":
            if value.lower() in cur.lower():
                continue
            proposed = f"{cur}\n{value}".strip()[:10_000]
        else:
            if value == cur:
                continue
            proposed = value[: 2000 if field == "description" else 300]
        out.append(
            {
                "field": field,
                "current_value": cur,
                "proposed_value": proposed,
                "evidence": str(p.get("evidence") or "").strip()[:500],
            }
        )
    return out[:MAX_PER_RUN]


async def store(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    source: str,
    source_ref: str | None,
    items: list[dict[str, Any]],
) -> int:
    pending = (
        await session.scalars(
            select(BrandProposal).where(
                BrandProposal.brand_id == brand_id, BrandProposal.status == "pending"
            )
        )
    ).all()
    n = 0
    for it in items:
        if any(
            p.field == it["field"] and p.proposed_value == it["proposed_value"] for p in pending
        ):
            continue
        session.add(
            BrandProposal(
                workspace_id=workspace_id,
                brand_id=brand_id,
                source=source,
                source_ref=(source_ref or None) and source_ref[:200],
                field=it["field"],
                current_value=it["current_value"],
                proposed_value=it["proposed_value"],
                evidence=it["evidence"],
            )
        )
        n += 1
    await session.commit()
    return n


async def list_pending(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> list[BrandProposal]:
    await get_brand(session, workspace_id, brand_id)
    return list(
        (
            await session.scalars(
                select(BrandProposal)
                .where(
                    BrandProposal.workspace_id == workspace_id,
                    BrandProposal.brand_id == brand_id,
                    BrandProposal.status == "pending",
                )
                .order_by(BrandProposal.created_at.desc())
            )
        ).all()
    )


async def _get(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID, proposal_id: uuid.UUID
) -> BrandProposal:
    p = await session.scalar(
        select(BrandProposal).where(
            BrandProposal.id == proposal_id,
            BrandProposal.workspace_id == workspace_id,
            BrandProposal.brand_id == brand_id,
        )
    )
    if not p:
        raise AppError(404, "not_found", "Proposal not found")
    if p.status != "pending":
        raise AppError(409, "already_decided", "This proposal was already decided")
    return p


def _merged(p: BrandProposal, latest: Any) -> Any:
    """Apply the proposal to the latest value, keeping any edit made since."""
    if p.field in LIST_FIELDS:
        added = [x for x in p.proposed_value if not _has(p.current_value or [], x)]
        out = list(latest)
        for x in added:
            if not _has(out, x):
                out.append(x)
        return out
    if p.field == "notes" and str(p.proposed_value).startswith(str(p.current_value or "")):
        extra = str(p.proposed_value)[len(str(p.current_value or "")) :].strip()
        return f"{latest}\n{extra}".strip()[:10_000] if extra not in latest else latest
    return p.proposed_value


async def accept(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    brand_id: uuid.UUID,
    proposal_id: uuid.UUID,
) -> BrandProposal:
    p = await _get(session, workspace_id, brand_id, proposal_id)
    brand = await get_brand(session, workspace_id, brand_id)
    g = await latest_guidelines(session, workspace_id, brand_id)
    value = _merged(p, current_values(brand, g)[p.field])
    if p.field in BRAND_FIELDS:
        await update_brand(
            session, workspace_id, user_id, brand_id, BrandUpdate(**{p.field: value or None})
        )
    else:
        data = GuidelinesIn.model_validate(g.model_dump())
        if p.field == "audience_segments":
            data.audience.segments = value
        elif p.field == "pain_points":
            data.audience.pain_points = value
        elif p.field == "voice_tone":
            data.voice.tone = value
        elif p.field == "voice_traits":
            data.voice.traits = value
        else:
            setattr(data, p.field, value)
        await save_guidelines(session, workspace_id, user_id, brand_id, data)
    p.status, p.decided_by, p.decided_at = "accepted", user_id, datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="accept",
        entity="brand_proposal",
        entity_id=p.id,
        diff={"field": p.field},
    )
    await session.commit()
    await session.refresh(p)
    return p


async def dismiss(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    brand_id: uuid.UUID,
    proposal_id: uuid.UUID,
) -> BrandProposal:
    p = await _get(session, workspace_id, brand_id, proposal_id)
    p.status, p.decided_by, p.decided_at = "dismissed", user_id, datetime.now(UTC)
    await session.commit()
    await session.refresh(p)
    return p


async def start_update(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID | None,
    source: str,
    source_ref: str | None,
    extra: dict[str, Any],
) -> WorkflowRun:
    """Queue a brand_update run (it shows in the Activity log like any agent run)."""
    run = WorkflowRun(
        workspace_id=workspace_id,
        brand_id=brand_id,
        created_by=user_id,
        intent="brand_update",
        title=f"Brand check: {source_ref or source.replace('_', ' ')}"[:200],
        request={"source": source, "source_ref": source_ref, **extra},
        trace_id=uuid.uuid4().hex,
    )
    session.add(run)
    await session.commit()
    await session.refresh(run)
    pool = await jobs.get_pool()
    try:
        await pool.enqueue_job("run_workflow_job", str(run.id), _job_id=f"run:{run.id}")
    except Exception:  # the queue being down must not break the upload or the save
        run.status, run.error = "failed", "Queue unavailable"
        await session.commit()
    return run
