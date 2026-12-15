"""Prompt building and the structured draft call used by the Content Creation agent.

The pipeline itself (brief -> brand context -> draft -> validation -> revision ->
save) is the LangGraph workflow in app/ai/agents; this module holds the pieces
that are specific to writing one draft.
"""

from pathlib import Path
from string import Template
from typing import Any

from pydantic import Field, ValidationError

from app.ai.agents.context import RunFailed, call_llm
from app.ai.guardrails.content_checks import PLATFORM_LIMITS
from app.ai.llm.provider import LLMResult
from app.ai.rag.retrieval import Retrieved
from app.modules.content.schemas import DraftPayload, GenerateIn, ValidationReport

PROMPT_VERSION = "content_create/v2"
_PROMPTS = Path(__file__).resolve().parents[2] / "ai" / "llm" / "prompts"
_SYSTEM = Template((_PROMPTS / "content_create_v1.md").read_text(encoding="utf-8"))
AUTHOR = "Content Creation Agent"

FORMAT_LABEL = {
    "social_caption": "social media caption",
    "carousel_outline": "carousel post",
    "linkedin_post": "LinkedIn post",
    "reel": "Reel caption",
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
        "- visual_brief: the photo for this exact brief. Start with the main subject the brief"
        " is about, described concretely (what it is, shape, materials, colours), then the"
        " setting, light and crop. Write it so the image can be made without a product photo.\n"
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
        "- visual_brief: the cover photo for this exact brief: the main subject described"
        " concretely (what it is, shape, materials, colours), then setting, light and the"
        " overall look of the carousel.\n"
        "- alt_text: one sentence describing the cover."
    ),
    "linkedin_post": (
        "- hook: the first 1-2 lines, written to earn the 'see more' click.\n"
        "- body: 120-250 words, short paragraphs, professional but human; a story or insight.\n"
        "- cta: end with a question or invitation that starts a conversation.\n"
        "- hashtags: 3 relevant hashtags at most.\n"
        "- visual_brief: an image that fits this exact brief, with its main subject described"
        " concretely (what it is, shape, materials, colours) and the setting.\n"
        "- alt_text: one sentence describing that image.\n"
        "- slides: empty list."
    ),
    "reel": (
        "- hook: the caption's opening line, under 125 characters.\n"
        "- body: 1-3 short paragraphs about what the video shows and what is said in it.\n"
        "- cta: one clear call to action in the brand's style.\n"
        "- hashtags: follow the hashtag policy.\n"
        "- alt_text: one sentence describing the video for screen readers."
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


GenerationFailed = RunFailed  # kept for readability at call sites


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


def source_label(p: Retrieved) -> str:
    label = p.filename
    if p.section:
        label += f" · {p.section}"
    if p.page:
        label += f" · p.{p.page}"
    return label[:200]


async def write_draft(
    *, node: str, purpose: str, system: str, user: str
) -> tuple[DraftOutput, LLMResult]:
    """One structured call + one repair retry if the output fails schema validation."""
    attempt_user = user
    for attempt in range(2):
        res = await call_llm(
            node=node,
            purpose=purpose if attempt == 0 else f"{purpose}_repair",
            prompt_version=PROMPT_VERSION,
            system=system,
            user=attempt_user,
            schema=DRAFT_SCHEMA,
        )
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


def feedback_prompt(user: str, draft: DraftOutput, feedback: str) -> str:
    """Rewrite a draft the way a human reviewer asked."""
    return (
        f"{user}\n\nA human reviewer read your draft and asked for these changes:\n"
        f"<reviewer_feedback>\n{feedback.strip()}\n</reviewer_feedback>\n\n"
        f"Current draft (JSON):\n{draft.model_dump_json()}\n\n"
        "Rewrite the draft so it does what the reviewer asked. Keep everything they didn't "
        "ask to change, stay on brand, and still follow every rule above. Facts still come "
        "only from the retrieved passages."
    )


def revision_prompt(user: str, draft: DraftOutput, report: ValidationReport) -> str:
    problems = "\n".join(f"- {e.message}" for e in report.errors)
    return (
        f"{user}\n\nYour previous draft broke these rules:\n{problems}\n\n"
        f"Previous draft (JSON):\n{draft.model_dump_json()}\n\n"
        "Rewrite the draft so it fixes every problem above while keeping what was good. "
        "Do not use the flagged words or claims in any form."
    )
