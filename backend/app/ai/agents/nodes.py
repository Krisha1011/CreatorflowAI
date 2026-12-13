"""The agents. Each node is a plain async function: state in -> (partial state, summary).

Nodes never talk to each other directly; the graph moves state between them. The
step recorder (graph.py) wraps each one to log a workflow_steps row and stream
progress events.
"""

import asyncio
import uuid
from pathlib import Path
from string import Template
from typing import Any

from langgraph.types import interrupt

from app.ai.agents import insight_tools, tools
from app.ai.agents.context import call_llm, current
from app.ai.agents.state import Draft, Slot, WorkflowState
from app.ai.guardrails.content_checks import BrandRules, validate_draft
from app.ai.rag.answer import context_block
from app.ai.rag.retrieval import Retrieved
from app.core.audit import audit
from app.core.db import get_sessionmaker
from app.modules.campaigns.models import Campaign
from app.modules.content.generation import (
    AUTHOR,
    FORMAT_LABEL,
    PLATFORM_LABEL,
    PROMPT_VERSION,
    DraftOutput,
    build_brief,
    build_system_prompt,
    feedback_prompt,
    revision_prompt,
    source_label,
    write_draft,
)
from app.modules.content.schemas import DraftPayload, GenerateIn, ValidationReport
from app.modules.workflows.models import WorkflowRun

MAX_REVISIONS = 2
STRATEGY_PROMPT_VERSION = "content_strategy/v1"
_PROMPTS = Path(__file__).resolve().parents[1] / "llm" / "prompts"
_STRATEGY = Template((_PROMPTS / "content_strategy_v1.md").read_text(encoding="utf-8"))

Out = tuple[dict[str, Any], str]


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def _campaign_id(state: WorkflowState) -> uuid.UUID | None:
    cid = state.get("request", {}).get("campaign_id")
    return uuid.UUID(cid) if cid else None


def _ids(state: WorkflowState) -> tuple[uuid.UUID, uuid.UUID]:
    return uuid.UUID(state["workspace_id"]), uuid.UUID(state["brand_id"])


# Instagram alternates captions and carousels; LinkedIn gets LinkedIn posts.
FORMATS_FOR = {
    "instagram": ["social_caption", "carousel_outline"],
    "linkedin": ["linkedin_post"],
    "facebook": ["social_caption"],
}


def plan_slots(request: dict[str, Any], intent: str) -> list[Slot]:
    if intent == "single_post":
        return [
            Slot(
                key="p1",
                format=request["format"],
                platform=request["platform"],
                brief=request["brief"],
                tone=request.get("tone", "Friendly and engaging"),
                goal=request.get("goal", "Engagement"),
                angle="",
                product_id=request.get("product_id"),
            )
        ]
    channels: list[str] = request["channels"]
    used: dict[str, int] = {}
    slots: list[Slot] = []
    for i in range(request["posts"]):
        platform = channels[i % len(channels)]
        options = FORMATS_FOR.get(platform, ["social_caption"])
        fmt = options[used.get(platform, 0) % len(options)]
        used[platform] = used.get(platform, 0) + 1
        slots.append(
            Slot(
                key=f"p{i + 1}",
                format=fmt,
                platform=platform,
                brief=request["objective"],
                tone=request.get("tone", "Friendly and engaging"),
                goal=request.get("goal", "Engagement"),
                angle="",
                product_id=request.get("product_id"),
            )
        )
    return slots


# ---------- supervisor (rules-based router) ----------
async def _revision_intake(state: WorkflowState) -> Out:
    """Revise intent: start from the saved post and the reviewer's request."""
    ws, _ = _ids(state)
    req = state["request"]
    asset = await tools.load_content("supervisor", ws, uuid.UUID(req["content_id"]))
    brief = asset.brief or {}
    slot = Slot(
        key="p1",
        format=asset.format,
        platform=asset.platform,
        brief=str(brief.get("brief") or asset.title),
        tone=str(brief.get("tone") or "Friendly and engaging"),
        goal=str(brief.get("goal") or "Engagement"),
        angle="",
        product_id=brief.get("product_id"),
    )
    prior = Draft(
        key="p1",
        format=asset.format,
        platform=asset.platform,
        request=dict(brief),
        payload=asset.current,
        assumptions=[],
        sources_used=[],
        sources=list(asset.sources or []),
        model="",
        validation=asset.validation,
        revisions=0,
        content_id=str(asset.id),
    )
    feedback = str(req.get("feedback") or "").strip()
    constraints = {
        "channels": [asset.platform],
        "formats": [asset.format],
        "tone": slot["tone"],
        "goal": slot["goal"],
        "posts": 1,
    }
    short = feedback if len(feedback) <= 80 else feedback[:77] + "..."
    summary = f"Revision of {FORMAT_LABEL[asset.format]}: “{short}”"
    return {
        "slots": [slot],
        "drafts": [prior],
        "constraints": constraints,
        "revision_count": 0,
        "feedback": feedback,
        "feedback_done": False,
    }, summary


async def supervisor(state: WorkflowState) -> Out:
    intent = state["intent"]
    if intent == "revise":
        return await _revision_intake(state)
    slots = plan_slots(state["request"], intent)
    if intent == "single_post":
        s = slots[0]
        summary = f"Single post: {FORMAT_LABEL[s['format']]} for {PLATFORM_LABEL[s['platform']]}"
    else:
        names = sorted({PLATFORM_LABEL[s["platform"]] for s in slots})
        summary = f"Campaign: {_plural(len(slots), 'post')} across {', '.join(names)}"
    constraints = {
        "channels": sorted({s["platform"] for s in slots}),
        "formats": [s["format"] for s in slots],
        "tone": slots[0]["tone"],
        "goal": slots[0]["goal"],
        "posts": len(slots),
    }
    return {"slots": slots, "constraints": constraints, "revision_count": 0}, summary


def route_after_brand(state: WorkflowState) -> str:
    return "content_strategy" if state["intent"] == "campaign" else "content_creation"


# ---------- brand intelligence ----------
def _passages(state: WorkflowState) -> list[Retrieved]:
    return [
        Retrieved(
            chunk_id=uuid.UUID(p["chunk_id"]),
            document_id=uuid.UUID(p["document_id"]),
            filename=p["filename"],
            doc_type=p["doc_type"],
            section=p["section"],
            page=p["page"],
            score=p["score"],
            text=p["text"],
        )
        for p in state.get("brand_context", {}).get("passages", [])
    ]


async def brand_intelligence(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    _, g = await tools.get_brand_profile("brand_intelligence", ws, brand_id)
    req = state["request"]
    topic = req.get("brief") or req.get("objective", "")
    formats = ", ".join(sorted({FORMAT_LABEL[f] for f in state["constraints"]["formats"]}))
    query = f"{topic}\n{formats}. Goal: {state['constraints']['goal']}"
    # The brand's documents can be switched off for one post: then none are read.
    use_documents = req.get("use_documents", True) is not False
    found = (
        await tools.retrieve_knowledge("brand_intelligence", ws, brand_id, query, k=6)
        if use_documents
        else []
    )
    passages = [
        {
            "chunk_id": str(p.chunk_id),
            "document_id": str(p.document_id),
            "filename": p.filename,
            "doc_type": p.doc_type,
            "section": p.section,
            "page": p.page,
            "score": float(p.score),
            "text": p.text,
        }
        for p in found
    ]
    n = len(passages)
    summary = (
        "Brand documents switched off for this post: writing from the brand profile only"
        if not use_documents
        else f"Brand context retrieved · {_plural(n, 'source')}"
        if n
        else "No brand documents yet: writing from the brand profile only"
    )
    return {"brand_context": {"guideline_version": g.version, "passages": passages}}, summary


# ---------- content strategy (campaigns) ----------
_STR = {"type": "STRING"}
STRATEGY_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "theme": _STR,
        "pillars": {"type": "ARRAY", "items": _STR},
        "posts": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {"angle": _STR, "brief": _STR},
                "required": ["angle", "brief"],
            },
        },
    },
    "required": ["theme", "pillars", "posts"],
    "propertyOrdering": ["theme", "pillars", "posts"],
}


async def content_strategy(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    brand, g = await tools.get_brand_profile("content_strategy", ws, brand_id)
    slots = state["slots"]
    system = _STRATEGY.safe_substitute(
        brand_name=brand.name,
        brand_description=brand.description or "(no description)",
        voice=g.voice.tone or "-",
        audience=", ".join(g.audience.segments) or "-",
        claims_to_avoid=", ".join(g.claims_to_avoid) or "none",
        post_count=len(slots),
    )
    lines = "\n".join(
        f"{i}. {FORMAT_LABEL[s['format']]} for {PLATFORM_LABEL[s['platform']]}"
        for i, s in enumerate(slots, 1)
    )
    passages = _passages(state)
    req = state["request"]
    user = (
        f"Campaign objective: {req['objective']}\nTone: {req.get('tone')}\n"
        f"Goal: {req.get('goal')}\n\nSlots:\n{lines}"
    )
    if passages:
        user = f"{context_block(passages)}\n\n{user}"
    res = await call_llm(
        node="content_strategy",
        purpose="content_strategy",
        prompt_version=STRATEGY_PROMPT_VERSION,
        system=system,
        user=user,
        schema=STRATEGY_SCHEMA,
        temperature=0.6,
        max_tokens=1500,
    )
    data = res.data if isinstance(res.data, dict) else {}
    posts = [p for p in data.get("posts") or [] if isinstance(p, dict)]
    planned: list[Slot] = []
    for i, s in enumerate(slots):
        p = posts[i] if i < len(posts) else {}
        angle = str(p.get("angle") or "").strip()[:120]
        detail = str(p.get("brief") or "").strip()
        brief = req["objective"]
        if angle or detail:
            brief = f"{req['objective']}\nAngle: {angle}\n{detail}".strip()
        planned.append(Slot(**{**s, "angle": angle, "brief": brief[:2000]}))
    strategy = {
        "theme": str(data.get("theme") or "").strip()[:200],
        "pillars": [str(x)[:80] for x in (data.get("pillars") or [])][:4],
        "posts": [{"key": s["key"], "angle": s["angle"]} for s in planned],
    }
    summary = f"Plan: {strategy['theme'] or 'campaign'} · {_plural(len(planned), 'post')}"
    cid = _campaign_id(state)
    if cid:
        mix: dict[str, int] = {}
        for sl in planned:
            label = FORMAT_LABEL[sl["format"]]
            mix[label] = mix.get(label, 0) + 1
        async with get_sessionmaker()() as db:
            camp = await db.get(Campaign, cid)
            if camp and camp.workspace_id == ws:
                camp.strategy = {
                    "theme": strategy["theme"],
                    "pillars": strategy["pillars"],
                    "content_mix": mix,
                }
                await db.commit()
    return {"slots": planned, "strategy": strategy}, summary


# ---------- content creation (parallel) ----------
def _request(state: WorkflowState, slot: Slot) -> GenerateIn:
    return GenerateIn(
        brand_id=uuid.UUID(state["brand_id"]),
        brief=slot["brief"] if len(slot["brief"]) >= 10 else f"{slot['brief']} (post)",
        format=slot["format"],
        platform=slot["platform"],
        tone=slot["tone"][:60],
        goal=slot["goal"][:60],
        product_id=slot.get("product_id"),
    )


async def _write_one(
    state: WorkflowState,
    slot: Slot,
    brand: Any,
    g: Any,
    prior: Draft | None,
    feedback: str | None = None,
) -> Draft:
    req = _request(state, slot)
    passages = _passages(state)
    system = build_system_prompt(brand, g, req)
    user = f"{context_block(passages)}\n\n{build_brief(req)}" if passages else build_brief(req)
    if prior is None:
        draft, res = await write_draft(
            node="content_creation", purpose="content_create", system=system, user=user
        )
        revisions = 0
    else:
        before = DraftOutput.model_validate(
            {
                **prior["payload"],
                "slides": prior["payload"].get("slides") or [],
                "sources_used": prior.get("sources_used", []),
                "assumptions": prior.get("assumptions", []),
            }
        )
        if feedback:
            draft, res = await write_draft(
                node="content_creation",
                purpose="content_feedback",
                system=system,
                user=feedback_prompt(user, before, feedback),
            )
        else:
            report = ValidationReport.model_validate(prior["validation"])
            draft, res = await write_draft(
                node="content_creation",
                purpose="content_revise",
                system=system,
                user=revision_prompt(user, before, report),
            )
        revisions = prior.get("revisions", 0) + 1
    payload = DraftPayload.model_validate(draft.model_dump())
    if req.format != "carousel_outline":
        payload.slides = None
    cited = [passages[i - 1] for i in dict.fromkeys(draft.sources_used) if 1 <= i <= len(passages)]
    return Draft(
        key=slot["key"],
        format=slot["format"],
        platform=slot["platform"],
        request=req.model_dump(mode="json"),
        payload=payload.model_dump(mode="json"),
        assumptions=draft.assumptions[:20],
        sources_used=list(draft.sources_used),
        sources=[{"chunk_id": str(p.chunk_id), "label": source_label(p)} for p in cited],
        model=res.model,
        validation={"errors": [], "warnings": [], "voice_score": None},
        revisions=revisions,
        **({"content_id": prior["content_id"]} if prior and prior.get("content_id") else {}),
    )


async def content_creation(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    brand, g = await tools.get_brand_profile("content_creation", ws, brand_id)
    ctx = current()
    existing = {d["key"]: d for d in state.get("drafts") or []}
    slots = {s["key"]: s for s in state["slots"]}
    feedback = state.get("feedback")
    if feedback and not state.get("feedback_done"):
        # Revise intent: rewrite the saved post the way the reviewer asked (once).
        await ctx.emit("content_creation", "progress", "Rewriting with the reviewer's request")
        written = await asyncio.gather(
            *(_write_one(state, slots[k], brand, g, d, feedback) for k, d in existing.items())
        )
        return {"drafts": list(written), "feedback_done": True}, (
            f"Rewrote {_plural(len(written), 'draft')} from the reviewer's request"
        )
    if not existing:
        todo: list[tuple[Slot, Draft | None]] = [(s, None) for s in state["slots"]]
        revision_count = state.get("revision_count", 0)
        await ctx.emit("content_creation", "progress", f"Drafting {_plural(len(todo), 'post')}")
    else:
        todo = [(slots[k], d) for k, d in existing.items() if d["validation"]["errors"]]
        revision_count = state.get("revision_count", 0) + 1
        issues = sum(len(d["validation"]["errors"]) for _, d in todo if d)
        await ctx.emit(
            "content_creation", "progress", f"Revising to fix {_plural(issues, 'issue')}"
        )
    written = await asyncio.gather(*(_write_one(state, s, brand, g, d) for s, d in todo))
    for d in written:
        existing[d["key"]] = d
    drafts = [existing[s["key"]] for s in state["slots"] if s["key"] in existing]
    verb = "Revised" if revision_count > state.get("revision_count", 0) else "Wrote"
    return {"drafts": drafts, "revision_count": revision_count}, (
        f"{verb} {_plural(len(written), 'draft')}"
    )


# ---------- validation (deterministic, not an agent) ----------
async def validation(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    _, g = await tools.get_brand_profile("validation", ws, brand_id)
    rules = BrandRules(g.words_to_avoid, g.claims_to_avoid, g.hashtag_policy)
    originals = await insight_tools.competitor_texts("validation", ws, brand_id)
    drafts: list[Draft] = []
    errors = warnings = 0
    for d in state["drafts"]:
        report = validate_draft(
            DraftPayload.model_validate(d["payload"]),
            fmt=d["format"],
            platform=d["platform"],
            rules=rules,
            originals=originals,
        )
        errors += len(report.errors)
        warnings += len(report.warnings)
        drafts.append(Draft(**{**d, "validation": report.model_dump(mode="json")}))
    summary = f"Validation: {_plural(errors, 'error')} · {_plural(warnings, 'warning')}"
    return {"drafts": drafts, "validation": {"errors": errors, "warnings": warnings}}, summary


def route_after_validation(state: WorkflowState) -> str:
    has_errors = any(d["validation"]["errors"] for d in state["drafts"])
    if has_errors and state.get("revision_count", 0) < MAX_REVISIONS:
        return "content_creation"
    return "save_drafts"


# ---------- save ----------
async def save_drafts(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    run_id = uuid.UUID(state["run_id"])
    user_id = uuid.UUID(state["user_id"]) if state.get("user_id") else None
    if state["intent"] == "revise":
        saved: list[Draft] = []
        for d in state["drafts"]:
            version = await tools.save_revision(
                "save_drafts",
                workspace_id=ws,
                content_id=uuid.UUID(d["content_id"]),
                run_id=run_id,
                draft=dict(d),
                feedback=state.get("feedback") or "",
                author=AUTHOR,
                prompt_version=PROMPT_VERSION,
                guideline_version=state["brand_context"]["guideline_version"],
            )
            saved.append(d)
        async with get_sessionmaker()() as s:
            run = await s.get(WorkflowRun, run_id)
            if run:
                run.result = {**(run.result or {}), "content_ids": [d["content_id"] for d in saved]}
            audit(
                s,
                actor_id=user_id,
                workspace_id=ws,
                action="ai_revise",
                entity="content",
                entity_id=uuid.UUID(saved[0]["content_id"]),
                diff={"run_id": state["run_id"], "version": version},
            )
            await s.commit()
        return {"drafts": saved}, f"Saved as version {version} for the editor to check"
    campaign = state["intent"] == "campaign"
    drafts: list[Draft] = []
    for_review = 0
    for d in state["drafts"]:
        # Campaign drafts stay with the editor, who sends the whole campaign for review.
        status = "draft"
        for_review += not d["validation"]["errors"]
        cid = await tools.save_draft(
            "save_drafts",
            workspace_id=ws,
            brand_id=brand_id,
            run_id=run_id,
            user_id=user_id,
            campaign_id=_campaign_id(state),
            draft=dict(d),
            status=status,
            author=AUTHOR,
            prompt_version=PROMPT_VERSION,
            guideline_version=state["brand_context"]["guideline_version"],
        )
        drafts.append(Draft(**{**d, "content_id": str(cid)}))
    ids = [d["content_id"] for d in drafts]
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, run_id)
        if run:
            run.result = {**(run.result or {}), "content_ids": ids}
            if state.get("strategy"):
                run.result = {**run.result, "strategy": state["strategy"]}
        for d in drafts:
            audit(
                s,
                actor_id=user_id,
                workspace_id=ws,
                action="generate",
                entity="content",
                entity_id=uuid.UUID(d["content_id"]),
                diff={
                    "format": d["format"],
                    "platform": d["platform"],
                    "revisions": d.get("revisions", 0),
                    "run_id": state["run_id"],
                },
            )
        await s.commit()
    summary = f"Saved {_plural(len(drafts), 'draft')}"
    if campaign:
        summary += f" · {for_review} ready for the editor to send for review"
    return {"drafts": drafts}, summary


# ---------- creative asset (Phase 7) ----------
async def creative_asset(state: WorkflowState) -> Out:
    """Give every saved post its finished image(s). An AI revision redoes the image
    only when the reviewer's comment is about it, and the new image follows that comment. Image problems never fail the run:
    the post says what went wrong and can be regenerated."""
    from app.ai.images.creative import wants_new_image
    from app.core.config import get_settings

    if state["intent"] == "revise" and not wants_new_image(state.get("feedback") or ""):
        return {}, "Kept the current image(s): the request was about the text"
    ws, _ = _ids(state)
    ids = [uuid.UUID(d["content_id"]) for d in state["drafts"] if d.get("content_id")]
    if not ids:
        return {}, "No posts to illustrate"
    # On a revision the reviewer's words about the image guide the new one.
    notes = (state.get("feedback") or "").strip() if state["intent"] == "revise" else ""
    outcomes = await tools.generate_post_images(
        "creative_asset",
        workspace_id=ws,
        content_ids=ids,
        run_id=uuid.UUID(state["run_id"]),
        feedback=notes[:300] or None,
    )
    made = sum(o.made for o in outcomes)
    problems = [o.error for o in outcomes if o.error]
    ctx = current()
    ctx.cost_usd += made * get_settings().image_price_usd
    summary = f"Made {_plural(made, 'image')} for {_plural(len(ids), 'post')}"
    if problems:
        summary += f" · {problems[0]}"
    return {}, summary


def route_after_images(state: WorkflowState) -> str:
    return "human_approval" if state["intent"] == "campaign" else "__end__"


# ---------- human approval (interrupt) ----------
async def human_approval(state: WorkflowState) -> Out:
    """Pauses the graph. Nothing here runs twice: interrupt() is the first statement,
    and LangGraph re-runs the node from the top only once, on resume."""
    decision: dict[str, Any] = interrupt(
        {"content_ids": [d["content_id"] for d in state["drafts"]], "kind": "campaign_approval"}
    )
    ws, _ = _ids(state)
    ids = [uuid.UUID(d["content_id"]) for d in state["drafts"]]
    actor = uuid.UUID(decision["user_id"]) if decision.get("user_id") else None
    comment = (decision.get("comment") or "").strip() or None
    if decision.get("action") == "approve":
        moved = await tools.set_review_status(
            "human_approval",
            workspace_id=ws,
            content_ids=ids,
            from_status="in_review",
            to_status="approved",
            actor_id=actor,
        )
        # The campaign decision usually moved the posts already; count this run's drafts.
        n = len(moved) or len(ids)
        status, summary = "approved", f"Approved · {_plural(n, 'post')} ready to schedule"
        action = "approve"
    else:
        moved = await tools.set_review_status(
            "human_approval",
            workspace_id=ws,
            content_ids=ids,
            from_status="in_review",
            to_status="draft",
            comment=comment,
            actor_id=actor,
        )
        status = "changes_requested"
        summary = f"Changes requested · {_plural(len(moved) or len(ids), 'draft')} sent back"
        action = "request-changes"
    async with get_sessionmaker()() as s:
        for cid in moved:
            audit(
                s,
                actor_id=actor,
                workspace_id=ws,
                action=action,
                entity="content",
                entity_id=cid,
                diff={"run_id": state["run_id"], "comment": comment},
            )
        await s.commit()
    return {"approval_status": status, "review_comment": comment}, summary


def route_after_approval(state: WorkflowState) -> str:
    return "calendar" if state.get("approval_status") == "approved" else "__end__"


# ---------- calendar & campaign ----------
async def calendar(state: WorkflowState) -> Out:
    from sqlalchemy import select

    from app.modules.content.models import ContentAsset

    ws, _ = _ids(state)
    ids = [uuid.UUID(d["content_id"]) for d in state["drafts"]]
    async with get_sessionmaker()() as s:
        rows = (
            await s.scalars(
                select(ContentAsset).where(
                    ContentAsset.workspace_id == ws,
                    ContentAsset.id.in_(ids),
                    ContentAsset.status == "approved",
                )
            )
        ).all()
    by_id = {a.id: a for a in rows}
    items = [
        {
            "content_id": str(a.id),
            "title": a.title,
            "platform": a.platform,
            "format": a.format,
        }
        for cid in ids
        if (a := by_id.get(cid))
    ]
    proposal = await tools.propose_slots(
        "calendar", workspace_id=ws, items=items, campaign_id=_campaign_id(state)
    )
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, uuid.UUID(state["run_id"]))
        if run:
            run.result = {**(run.result or {}), "schedule_proposal": proposal}
            await s.commit()
    if not proposal:
        return {"schedule_proposal": []}, "Nothing approved, so nothing to schedule"
    return {"schedule_proposal": proposal}, f"Proposed {_plural(len(proposal), 'slot')}"
