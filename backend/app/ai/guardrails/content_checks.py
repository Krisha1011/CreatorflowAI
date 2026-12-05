"""Deterministic draft validators (code, not prompts).

errors   -> block "Send for review"
warnings -> shown to the user, don't block

Checks: brand words/claims to avoid (exact + fuzzy), generic risky claims,
platform limits, hashtag policy, required fields, carousel shape, and originality
(nothing copied from a competitor's post, no competitor named).
"""

import re
from dataclasses import dataclass
from difflib import SequenceMatcher

from app.ai.guardrails.originality import Originals, copied, named
from app.modules.content.schemas import DraftPayload, ValidationIssue, ValidationReport

# Caption/post character limits per platform.
PLATFORM_LIMITS: dict[str, int] = {
    "instagram": 2200,
    "linkedin": 3000,
    "facebook": 63_206,
    "youtube": 5000,
}
MAX_HASHTAGS = {"instagram": 30, "linkedin": 30, "facebook": 30, "youtube": 15}
FUZZY_THRESHOLD = 0.86

# Generic health / financial / absolute promises (plan: "guaranteed", "best in the world",
# "100%", medical/financial promises).
RISKY_PATTERNS: list[tuple[str, str]] = [
    (r"\bguarantee[sd]?\b", "a guarantee"),
    (r"\b100\s?%", "an absolute 100% claim"),
    (r"\bbest in the world\b", "a 'best in the world' claim"),
    (r"\b(cures?|heals?)\b", "a medical claim"),
    (
        r"\btreats? (anxiety|insomnia|depression|stress|pain|acne|eczema|disease|illness)\b",
        "a medical claim",
    ),
    (r"\b(risk[- ]free|no risk)\b", "a risk-free promise"),
    (r"\bclinically (proven|tested)\b", "a clinical claim"),
    (r"\bmiracle\b", "a miracle claim"),
    (r"\b(get rich|double your money|guaranteed returns?)\b", "a financial promise"),
]


@dataclass
class BrandRules:
    words_to_avoid: list[str]
    claims_to_avoid: list[str]
    hashtag_policy: str = ""


def full_text(p: DraftPayload) -> str:
    """Everything a reader will see, for text checks."""
    parts = [p.hook, p.body, p.cta, " ".join(p.hashtags)]
    for s in p.slides or []:
        parts += [s.heading, s.text]
    return "\n".join(x for x in parts if x)


def caption_text(p: DraftPayload) -> str:
    """What gets posted as the caption (hook + body + CTA + hashtags)."""
    return "\n\n".join(x for x in [p.hook, p.body, p.cta, " ".join(p.hashtags)] if x)


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9%']+", text.lower())


def find_term(text: str, term: str) -> str | None:
    """Exact (word-boundary, case-insensitive) or fuzzy match of a banned term."""
    term = term.strip()
    if not term:
        return None
    if re.search(rf"(?<!\w){re.escape(term.lower())}(?!\w)", text.lower()):
        return term
    # Fuzzy: slide a window of the term's length over the text (catches
    # "guarenteed results", "smoke free", small rewordings).
    tw = _words(term)
    if len(" ".join(tw)) < 6:
        return None  # too short to fuzz safely
    words = _words(text)
    n = len(tw)
    target = " ".join(tw)
    for i in range(max(0, len(words) - n + 1)):
        window = " ".join(words[i : i + n])
        if SequenceMatcher(None, window, target).ratio() >= FUZZY_THRESHOLD:
            return window
    return None


def _hashtag_range(policy: str) -> tuple[int, int] | None:
    """Read '3-5 hashtags', 'Max 5', 'up to 4' from free text."""
    p = policy.lower()
    if m := re.search(r"(\d+)\s*(?:-|–|to)\s*(\d+)", p):  # noqa: RUF001 - hyphen, en dash or "to"
        return int(m.group(1)), int(m.group(2))
    if m := re.search(r"(?:max|maximum|up to|at most)\s*(\d+)", p):
        return 0, int(m.group(1))
    return None


def validate_draft(
    payload: DraftPayload,
    *,
    fmt: str,
    platform: str,
    rules: BrandRules,
    originals: Originals | None = None,
) -> ValidationReport:
    errors: list[ValidationIssue] = []
    warnings: list[ValidationIssue] = []
    text = full_text(payload)

    # Required fields
    if not payload.hook.strip():
        errors.append(
            ValidationIssue(code="missing_hook", message="The hook is empty.", field="hook")
        )
    if not payload.body.strip() and fmt != "carousel_outline":
        errors.append(
            ValidationIssue(code="missing_body", message="The body is empty.", field="body")
        )
    if not payload.cta.strip():
        warnings.append(
            ValidationIssue(code="missing_cta", message="No call to action.", field="cta")
        )

    # Brand rules
    for term in rules.words_to_avoid:
        if hit := find_term(text, term):
            errors.append(
                ValidationIssue(
                    code="banned_word",
                    message=f'Uses a word the brand avoids: "{term}"'
                    + (f' (found "{hit}")' if hit.lower() != term.lower() else "")
                    + ".",
                )
            )
    for claim in rules.claims_to_avoid:
        if hit := find_term(text, claim):
            errors.append(
                ValidationIssue(
                    code="banned_claim",
                    message=f'Makes a claim the brand avoids: "{claim}"'
                    + (f' (found "{hit}")' if hit.lower() != claim.lower() else "")
                    + ".",
                )
            )

    # Generic risky claims (skip ones already reported via the brand lists)
    reported = " ".join(e.message.lower() for e in errors)
    for pattern, label in RISKY_PATTERNS:
        if m := re.search(pattern, text, re.IGNORECASE):
            if m.group(0).lower() not in reported:
                errors.append(
                    ValidationIssue(
                        code="risky_claim",
                        message=f'Risky wording: "{m.group(0)}" reads as {label}.',
                    )
                )

    # Platform limits
    limit = PLATFORM_LIMITS.get(platform, 2200)
    length = len(caption_text(payload))
    if length > limit:
        errors.append(
            ValidationIssue(
                code="too_long",
                message=f"{length} characters; {platform} allows {limit}.",
                field="body",
            )
        )
    max_tags = MAX_HASHTAGS.get(platform, 30)
    if len(payload.hashtags) > max_tags:
        errors.append(
            ValidationIssue(
                code="hashtag_limit",
                message=f"{len(payload.hashtags)} hashtags; {platform} allows {max_tags}.",
                field="hashtags",
            )
        )
    if rng := _hashtag_range(rules.hashtag_policy):
        lo, hi = rng
        if not lo <= len(payload.hashtags) <= hi:
            warnings.append(
                ValidationIssue(
                    code="hashtag_policy",
                    message=f"{len(payload.hashtags)} hashtags; brand policy says {lo}-{hi}."
                    if lo
                    else f"{len(payload.hashtags)} hashtags; brand policy allows at most {hi}.",
                    field="hashtags",
                )
            )

    # Format specifics
    if fmt == "carousel_outline":
        n = len(payload.slides or [])
        if n == 0:
            errors.append(
                ValidationIssue(
                    code="missing_slides", message="A carousel needs slides.", field="slides"
                )
            )
        elif n > 20:
            errors.append(
                ValidationIssue(
                    code="too_many_slides",
                    message=f"{n} slides; the maximum is 20.",
                    field="slides",
                )
            )
        elif not 3 <= n <= 10:
            warnings.append(
                ValidationIssue(
                    code="slide_count", message=f"{n} slides; 3-10 works best.", field="slides"
                )
            )
    if platform == "instagram" and not (payload.alt_text or "").strip():
        warnings.append(
            ValidationIssue(
                code="missing_alt_text", message="Add alt text for accessibility.", field="alt_text"
            )
        )

    if originals:
        _check_originality(text, originals, errors, warnings)
    return ValidationReport(errors=errors, warnings=warnings, voice_score=None)


def _check_originality(
    text: str,
    originals: Originals,
    errors: list[ValidationIssue],
    warnings: list[ValidationIssue],
) -> None:
    for caption, username in originals.captions:
        if what := copied(text, caption):
            errors.append(
                ValidationIssue(
                    code="copies_competitor",
                    message=f"This copies {what} from a post by @{username}. "
                    "Rewrite it in your own words.",
                )
            )
            break
    if who := named(text, originals.names):
        warnings.append(
            ValidationIssue(
                code="names_competitor",
                message=f"This mentions {who}, a competitor you follow. Leave them out of "
                "your posts.",
            )
        )
