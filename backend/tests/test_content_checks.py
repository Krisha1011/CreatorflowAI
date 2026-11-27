"""Deterministic draft validators."""

from app.ai.guardrails.content_checks import BrandRules, find_term, validate_draft
from app.modules.content.schemas import DraftPayload, Slide

RULES = BrandRules(
    words_to_avoid=["cheap", "toxic-free"],
    claims_to_avoid=["cures anxiety", "guaranteed results", "100% smoke-free"],
    hashtag_policy="3-5 relevant hashtags",
)


def draft(**kw: object) -> DraftPayload:
    base: dict[str, object] = {
        "hook": "Meet Jasmine Courtyard.",
        "body": "Hand-poured soy wax with notes of jasmine and white tea.",
        "cta": "Find your scent.",
        "hashtags": ["#EmberAndWick", "#SoyCandles", "#HandPoured"],
        "visual_brief": "Amber jar on linen in evening light.",
        "alt_text": "An amber candle jar on linen.",
    }
    base.update(kw)
    return DraftPayload.model_validate(base)


def codes(report: object) -> tuple[list[str], list[str]]:
    return [e.code for e in report.errors], [w.code for w in report.warnings]  # type: ignore[attr-defined]


def test_clean_draft_passes() -> None:
    report = validate_draft(draft(), fmt="social_caption", platform="instagram", rules=RULES)
    assert codes(report) == ([], [])


def test_banned_words_and_claims_exact() -> None:
    d = draft(body="Not cheap, and it cures anxiety. Guaranteed results!")
    errors, _ = codes(validate_draft(d, fmt="social_caption", platform="instagram", rules=RULES))
    assert errors.count("banned_word") == 1
    assert errors.count("banned_claim") == 2


def test_banned_claim_fuzzy_match_catches_rewording() -> None:
    assert find_term("this candle is 100% smoke free", "100% smoke-free")
    assert find_term("Guarenteed results every time", "guaranteed results")
    assert find_term("a lovely cheapish gift", "cheap") is None  # word boundary, too short to fuzz


def test_risky_claims_are_errors_but_normal_words_are_not() -> None:
    d = draft(body="It heals the soul and treats anxiety.")
    errors, _ = codes(validate_draft(d, fmt="social_caption", platform="instagram", rules=RULES))
    assert errors.count("risky_claim") == 2
    fine = draft(body="Festive treats and saffron notes for Diwali evenings.")
    assert (
        codes(validate_draft(fine, fmt="social_caption", platform="instagram", rules=RULES))[0]
        == []
    )


def test_platform_length_and_hashtag_limits() -> None:
    long = draft(body="word " * 600)  # ~3000 chars
    errors, _ = codes(validate_draft(long, fmt="social_caption", platform="instagram", rules=RULES))
    assert "too_long" in errors
    ok_on_linkedin = draft(body="word " * 500)
    errors, _ = codes(
        validate_draft(ok_on_linkedin, fmt="linkedin_post", platform="linkedin", rules=RULES)
    )
    assert "too_long" not in errors
    tags = draft(hashtags=[f"#t{i}" for i in range(31)])
    errors, warnings = codes(
        validate_draft(tags, fmt="social_caption", platform="instagram", rules=RULES)
    )
    assert "hashtag_limit" in errors and "hashtag_policy" in warnings


def test_hashtag_policy_warning_and_missing_fields() -> None:
    d = draft(hashtags=["#One"], cta="", alt_text="")
    errors, warnings = codes(
        validate_draft(d, fmt="social_caption", platform="instagram", rules=RULES)
    )
    assert errors == []
    assert set(warnings) == {"hashtag_policy", "missing_cta", "missing_alt_text"}
    empty = draft(hook="", body="")
    errors, _ = codes(
        validate_draft(empty, fmt="social_caption", platform="instagram", rules=RULES)
    )
    assert {"missing_hook", "missing_body"} <= set(errors)


def test_carousel_needs_slides() -> None:
    d = draft(slides=[])
    errors, _ = codes(validate_draft(d, fmt="carousel_outline", platform="instagram", rules=RULES))
    assert "missing_slides" in errors
    two = draft(slides=[Slide(heading="a", text="b", visual_note="c")] * 2)
    _, warnings = codes(
        validate_draft(two, fmt="carousel_outline", platform="instagram", rules=RULES)
    )
    assert "slide_count" in warnings


def test_hashtags_are_normalised() -> None:
    d = DraftPayload(hashtags=["SoyCandles", "#soycandles", " hand poured ", ""])
    assert d.hashtags == ["#SoyCandles", "#handpoured"]
