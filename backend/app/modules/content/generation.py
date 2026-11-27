"""Content generation pipeline (Phase 4; becomes a LangGraph subgraph in Phase 5).

brief → brand profile + guidelines → retrieve brand context → LLM structured draft
→ deterministic validation → one targeted revision if there are errors → save
draft + version 1. Progress events stream to the UI as each step runs.
"""

import logging
import uuid
from pathlib import Path
from string import Template
from typing import Any

from pydantic import Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.guardrails.content_checks import PLATFORM_LIMITS, BrandRules, validate_draft
from app.ai.llm.provider import LLMError, LLMResult, get_llm
from app.ai.rag.answer import context_block
from app.ai.rag.embeddings import EmbeddingError
from app.ai.rag.retrieval import Retrieved, retrieve
from app.core.audit import audit
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.events import event, get_bus
from app.modules.brands.service import get_brand, latest_guidelines
from app.modules.content.models import ContentAsset, ContentVersion, LLMCall
from app.modules.content.schemas import (
    DraftPayload,
    GenerateIn,
    SourceRef,
    ValidationReport,
)
from app.modules.jobs.models import Job

log = logging.getLogger(__name__)

PROMPT_VERSION = "content_create/v1"
_PROMPTS = Path(__file__).resolve().parents[2] / "ai" / "llm" / "prompts"
_SYSTEM = Template((_PROMPTS / "content_create_v1.md").read_text(encoding="utf-8"))
MAX_REVISIONS = 1
AUTHOR = "Content Creation Agent"

FORMAT_LABEL = {
    "social_caption": "social media caption",
    "carousel_outline": "carousel post",
    "linkedin_post": "LinkedIn post",
}
PLATFORM_LABEL = {
    "instagram": "Instagram",
    "linkedin": "LinkedIn",
    "facebook": "Facebook",
    "youtube": "YouTube",
}
FORMAT_RULES = {
    "social_caption": (
        "- hook: the opening line, under 125 characters, that stops the scroll.\n"
        "- body: 2-5 short paragraphs (blank line between them).\n"
        "- cta: one clear call to action in the brand's style.\n"
        "- hashtags: follow the hashtag policy.\n"
        "- visual_brief: what the photo or graphic should show (subject, light, colours, crop).\n"
        "- alt_text: one sentence describing the visual for screen readers.\n"
        "- slides: empty list."
    ),
    "carousel_outline": (
        "- hook: the cover slide title, under 60 characters.\n"
        "- slides: 5-8 slides; each has a heading (under 40 characters), text (under 30 words)"
        " and a visual_note for the designer. The last slide carries the call to action.\n"
        "- body: the caption posted with the carousel, 1-3 short paragraphs.\n"
        "- cta: the call to action for the caption.\n"
        "- hashtags: follow the hashtag policy.\n"
        "- visual_brief: the overall look of the carousel.\n"
        "- alt_text: one sentence describing the cover."
    ),
    "linkedin_post": (
        "- hook: the first 1-2 lines, written to earn the 'see more' click.\n"
        "- body: 120-250 words, short paragraphs, professional but human; a story or insight.\n"
        "- cta: end with a question or invitation that starts a conversation.\n"
        "- hashtags: 3 relevant hashtags at most.\n"
        "- visual_brief: an optional image idea.\n"
        "- alt_text: one sentence describing that image.\n"
        "- slides: empty list."
    ),
}

_STR = {"type": "STRING"}
DRAFT_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "hook": _STR,
        "body": _STR,
        "cta": _STR,
        "hashtags": {"type": "ARRAY", "items": _STR},
        "visual_brief": _STR,
        "alt_text": _STR,
        "slides": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {"heading": _STR, "text": _STR, "visual_note": _STR},
                "required": ["heading", "text", "visual_note"],
            },
        },
        "sources_used": {"type": "ARRAY", "items": {"type": "INTEGER"}},
        "assumptions": {"type": "ARRAY", "items": _STR},
    },
    "required": [
        "hook",
        "body",
        "cta",
        "hashtags",
        "visual_brief",
        "alt_text",
        "slides",
        "sources_used",
        "assumptions",
    ],
    "propertyOrdering": [
        "hook",
        "body",
        "cta",
        "hashtags",
        "visual_brief",
        "alt_text",
        "slides",
        "sources_used",
        "assumptions",
    ],
}


class DraftOutput(DraftPayload):
    sources_used: list[int] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)


class GenerationFailed(RuntimeError):
    """A user-facing reason generation stopped."""


def _join(items: list[str]) -> str:
    return ", ".join(i for i in items if i) or "none specified"


def build_system_prompt(brand: Any, g: Any, req: GenerateIn) -> str:
    return _SYSTEM.safe_substitute(
        brand_name=brand.name,
        brand_description=brand.description or "(no description)",
        format_label=FORMAT_LABEL[req.format],
        platform_label=PLATFORM_LABEL[req.platform],
        voice=f"{g.voice.tone} ({_join(g.voice.traits)})"
        if g.voice.traits
        else g.voice.tone or "-",
        audience=_join(g.audience.segments),
        words_to_use=_join(g.words_to_use),
        words_to_avoid=_join(g.words_to_avoid),
        claims_to_avoid=_join(g.claims_to_avoid),
        cta_style=g.cta_style or "-",
        emoji_policy=g.emoji_policy,
        hashtag_policy=g.hashtag_policy or "3-5 relevant hashtags",
        notes=g.notes or "-",
        format_rules=FORMAT_RULES[req.format],
        char_limit=PLATFORM_LIMITS.get(req.platform, 2200),
    )


def build_brief(req: GenerateIn) -> str:
    return (
        f"Brief: {req.brief.strip()}\n"
        f"Tone: {req.tone}\n"
        f"Goal: {req.goal}\n"
        f"Write one {FORMAT_LABEL[req.format]} for {PLATFORM_LABEL[req.platform]}."
    )


def _label(p: Retrieved) -> str:
    label = p.filename
    if p.section:
        label += f" · {p.section}"
    if p.page:
        label += f" · p.{p.page}"
    return label[:200]


async def _call(
    session: AsyncSession,
    job: Job,
    *,
    purpose: str,
    system: str,
    user: str,
) -> tuple[DraftOutput, LLMResult]:
    """One LLM call + one repair retry if the output fails schema validation; logged."""
    llm = get_llm()
    s = get_settings()
    attempt_user = user
    for attempt in range(2):
        try:
            res = await llm.generate_json(
                system=system,
                user=attempt_user,
                schema=DRAFT_SCHEMA,
                temperature=0.7,
                max_tokens=2048,
            )
        except LLMError as exc:
            session.add(
                LLMCall(
                    workspace_id=job.workspace_id,
                    job_id=job.id,
                    purpose=purpose,
                    model=getattr(llm, "model_name", "unknown"),
                    prompt_version=PROMPT_VERSION,
                    status="error",
                    error=str(exc)[:500],
                )
            )
            await session.commit()
            raise
        session.add(
            LLMCall(
                workspace_id=job.workspace_id,
                job_id=job.id,
                purpose=purpose if attempt == 0 else f"{purpose}_repair",
                model=res.model,
                prompt_version=PROMPT_VERSION,
                tokens_in=res.tokens_in,
                tokens_out=res.tokens_out,
                cost_usd=round(
                    res.tokens_in * s.llm_price_in_per_m / 1e6
                    + res.tokens_out * s.llm_price_out_per_m / 1e6,
                    6,
                ),
                latency_ms=res.latency_ms,
            )
        )
        await session.commit()
        try:
            return DraftOutput.model_validate(res.data), res
        except ValidationError as exc:
            if attempt == 1:
                raise GenerationFailed(
                    "The model's draft didn't match the required format."
                ) from exc
            attempt_user = (
                f"{user}\n\nYour previous reply did not match the required JSON format "
                f"({exc.error_count()} problems). Reply again with valid JSON only."
            )
    raise GenerationFailed("Generation failed")


def _revision_prompt(user: str, draft: DraftOutput, report: ValidationReport) -> str:
    problems = "\n".join(f"- {e.message}" for e in report.errors)
    return (
        f"{user}\n\nYour previous draft broke these rules:\n{problems}\n\n"
        f"Previous draft (JSON):\n{draft.model_dump_json()}\n\n"
        "Rewrite the draft so it fixes every problem above while keeping what was good. "
        "Do not use the flagged words or claims in any form."
    )


async def run_generation(session: AsyncSession, job_id: uuid.UUID) -> ContentAsset | None:
    """Worker entry point. Publishes progress events; never raises for expected failures."""
    job = await session.get(Job, job_id)
    if not job or not job.input:
        return None
    bus = get_bus()
    run = str(job.id)

    async def emit(node: str, status: str, message: str, **extra: Any) -> None:
        await bus.publish(run, event(run, node, status, message, **extra))

    req = GenerateIn.model_validate(job.input)
    job.status, job.progress = "running", 5
    await session.commit()
    try:
        await emit("supervisor", "started", "Reading the brief")
        brand = await get_brand(session, job.workspace_id, req.brand_id)
        g = await latest_guidelines(session, job.workspace_id, req.brand_id)
        await emit(
            "supervisor",
            "completed",
            f"Brief: {FORMAT_LABEL[req.format]} for {PLATFORM_LABEL[req.platform]}",
        )

        await emit("brand_intelligence", "started", "Retrieving brand context")
        passages = await retrieve(
            session,
            workspace_id=job.workspace_id,
            brand_id=req.brand_id,
            query=f"{req.brief}\n{FORMAT_LABEL[req.format]} for {req.platform}. Goal: {req.goal}",
            k=6,
            exclude_flagged=True,
        )
        n = len(passages)
        await emit(
            "brand_intelligence",
            "completed",
            f"Brand context retrieved · {n} source{'s' if n != 1 else ''}"
            if n
            else "No brand documents yet: writing from the brand profile only",
        )
        job.progress = 30
        await session.commit()

        system = build_system_prompt(brand, g, req)
        user = f"{context_block(passages)}\n\n{build_brief(req)}" if passages else build_brief(req)
        rules = BrandRules(g.words_to_avoid, g.claims_to_avoid, g.hashtag_policy)

        await emit("content_creation", "started", "Drafting the post")
        draft, res = await _call(session, job, purpose="content_create", system=system, user=user)
        await emit("content_creation", "completed", "Draft written")
        job.progress = 70
        await session.commit()

        await emit("validation", "started", "Checking brand rules and platform limits")
        payload = DraftPayload.model_validate(draft.model_dump())
        report = validate_draft(payload, fmt=req.format, platform=req.platform, rules=rules)
        revisions = 0
        while report.errors and revisions < MAX_REVISIONS:
            revisions += 1
            await emit(
                "content_creation",
                "started",
                f"Revising to fix {len(report.errors)} issue{'s' if len(report.errors) != 1 else ''}",
            )
            draft, res = await _call(
                session,
                job,
                purpose="content_revise",
                system=system,
                user=_revision_prompt(user, draft, report),
            )
            payload = DraftPayload.model_validate(draft.model_dump())
            report = validate_draft(payload, fmt=req.format, platform=req.platform, rules=rules)
            await emit("content_creation", "completed", "Revision written")
        if req.format != "carousel_outline":
            payload.slides = None
        e, w = len(report.errors), len(report.warnings)
        await emit(
            "validation",
            "completed",
            f"Validation: {e} error{'s' if e != 1 else ''} · {w} warning{'s' if w != 1 else ''}",
        )

        cited = [
            passages[i - 1] for i in dict.fromkeys(draft.sources_used) if 1 <= i <= len(passages)
        ]
        sources = [SourceRef(chunk_id=str(p.chunk_id), label=_label(p)).model_dump() for p in cited]
        title = (payload.hook or req.brief).strip().splitlines()[0][:120]
        asset = ContentAsset(
            workspace_id=job.workspace_id,
            brand_id=req.brand_id,
            title=title,
            format=req.format,
            platform=req.platform,
            status="draft",
            brief=req.model_dump(mode="json"),
            current=payload.model_dump(mode="json"),
            validation=report.model_dump(mode="json"),
            sources=sources,
            created_by=job.created_by,
        )
        session.add(asset)
        await session.flush()
        session.add(
            ContentVersion(
                workspace_id=job.workspace_id,
                content_id=asset.id,
                version=1,
                payload=asset.current,
                validation=asset.validation,
                sources=sources,
                assumptions=draft.assumptions[:20],
                edited_by_user=False,
                author=AUTHOR,
                model=res.model,
                prompt_version=PROMPT_VERSION,
                guideline_version=g.version,
            )
        )
        audit(
            session,
            actor_id=job.created_by,
            workspace_id=job.workspace_id,
            action="generate",
            entity="content",
            entity_id=asset.id,
            diff={"format": req.format, "platform": req.platform, "revisions": revisions},
        )
        job.status, job.progress = "done", 100
        job.result = {"content_id": str(asset.id), "revisions": revisions}
        await session.commit()
        await emit("end", "done", "Draft saved", content_id=str(asset.id))
        return asset
    except (GenerationFailed, LLMError, EmbeddingError) as exc:
        message = str(exc)
    except AppError as exc:  # e.g. the brand was deleted while the job was queued
        message = exc.message
    except Exception:
        log.exception("generation failed for job %s", job_id)
        message = "Generation failed unexpectedly. Try again."
    await session.rollback()
    job.status, job.error = "failed", message[:500]
    await session.commit()
    await emit("end", "failed", message)
    return None
