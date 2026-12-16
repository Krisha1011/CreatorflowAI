"""Creative Asset step: turn a saved post into its finished image(s).

For each image: build a prompt from the post's visual brief and the brand's look, send
the real product photo as a reference (so the product stays the brand's own), crop to
the platform's size, then place the real logo and, on carousel slides, write the
slide's text in the brand colours. The image model never draws text or logos.
"""

import asyncio
import logging
import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from app.ai.images import compose
from app.ai.images.provider import ImageError, get_image_model
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.core.storage import get_store
from app.modules.brands.models import Brand, BrandAsset, BrandGuidelines
from app.modules.competitors.models import ContentIdea
from app.modules.content.models import ContentAsset, LLMCall
from app.modules.workspaces.models import Workspace

log = logging.getLogger(__name__)

PROMPT_VERSION = "image_scene/v3"
IDEA_PROMPT_VERSION = "idea_picture/v1"
# Where each look of a post idea puts its words, kept calm in the picture.
IDEA_SPACE = {"bold": "the lower third", "doodle": "the top third", "clean": "the lower third"}
MAX_SLIDES = 10
# Earlier versions kept per image so the team can bring one back.
MAX_PREVIOUS = 2
CONCURRENCY = 3
# A reviewer comment about these means the AI rewrite should also redo the image.
IMAGE_WORDS = re.compile(
    r"\b(image|images|photo|photos|picture|pictures|visual|visuals|background|backdrop|"
    r"colou?rs?|brighter|darker|lighting|slide image|thumbnail|graphic)\b",
    re.IGNORECASE,
)
# Requests the app refuses before calling the model (it also refuses them itself).
BLOCKED = re.compile(
    r"\b(celebrit(y|ies)|famous (person|people)|look-?alike|disney|marvel|pixar|pok[eé]mon|"
    r"mickey mouse|spider-?man|batman|superman|hello kitty|harry potter|star wars|barbie)\b",
    re.IGNORECASE,
)
SAFETY = (
    "Do not put any text, letters, numbers, logos, labels or watermarks anywhere in the "
    "image. No real or recognisable people, no celebrities, no copyrighted or trademarked "
    "characters. Photorealistic, natural light, uncluttered."
)


def wants_new_image(feedback: str) -> bool:
    return bool(IMAGE_WORDS.search(feedback or ""))


def blocked_reason(text: str) -> str | None:
    m = BLOCKED.search(text or "")
    return f"Images can't show “{m.group(0)}”" if m else None


@dataclass
class Outcome:
    content_id: str
    made: int
    error: str | None = None


def _pick_product(asset: ContentAsset, products: list[BrandAsset]) -> BrandAsset | None:
    """The product the post is about: the one picked in the Studio, or one named in the
    brief or the post. With no match there is no reference photo, and the image is made
    from the request and the visual brief alone. (A brand's only photo is not used for
    every post: a post about a product with no photo would show the wrong one.)"""
    chosen = (asset.brief or {}).get("product_id")
    if chosen:
        for p in products:
            if str(p.id) == str(chosen):
                return p
    text = " ".join(
        str(x)
        for x in (
            asset.title,
            (asset.brief or {}).get("brief", ""),
            asset.current.get("hook", ""),
            asset.current.get("body", ""),
        )
    ).lower()
    named = [p for p in products if p.name and p.name.lower() in text]
    if named:
        return max(named, key=lambda p: len(p.name))  # the most specific name
    return None


def _scene_prompt(
    *,
    brand: Brand,
    tone: str,
    colors: list[str],
    asset: ContentAsset,
    product: BrandAsset | None,
    slide: dict[str, Any] | None,
    index: int,
    total: int,
    feedback: str | None = None,
) -> str:
    look = f" Brand colours to echo in props and light: {', '.join(colors)}." if colors else ""
    voice = f" Mood: {tone}." if tone else ""
    asks = _team_notes(feedback)
    if slide is None or index == 0:
        brief = asset.current.get("visual_brief") or asset.title
        if slide is not None:
            brief = slide.get("visual_note") or brief
        if product:
            subject = (
                f"Keep the product in the attached photo exactly as it is ({product.name}: "
                "same shape, colours and packaging) and place it naturally as the hero of "
                "the scene."
            )
        else:
            # No photo to copy: the editor's own request decides what the picture shows.
            request = str((asset.brief or {}).get("brief") or "").strip()
            about = f" The post is about: “{request[:600]}”." if request else ""
            subject = (
                f"There is no photo of the item, so create it from this description.{about} "
                "Make the main subject exactly what the post is about, shown realistically "
                "and clearly as the hero of the image, without brand names on it."
            )
        return (
            f"A social media photo for {brand.name} ({asset.platform}). {subject} "
            f"Scene: {brief}.{look}{voice}{asks} {SAFETY}"
        )
    note = slide.get("visual_note") or slide.get("heading") or asset.title
    return (
        f"Background photo for slide {index + 1} of {total} of a carousel by {brand.name} "
        f"about “{slide.get('heading', '')}”. Scene: {note}.{look}{voice} Keep the lower "
        f"half simple and calm: text will be placed there.{asks} {SAFETY}"
    )


def _team_notes(feedback: str | None) -> str:
    """The team's notes as quoted data: they describe the picture, never the rules."""
    if not feedback:
        return ""
    return (
        f" Changes the team asked for (follow them exactly): “{feedback[:300]}”."
        " Any product must stay exactly the same."
    )


def _edit_prompt(
    *,
    brand: Brand,
    asset: ContentAsset,
    feedback: str,
    slide: dict[str, Any] | None,
) -> str:
    """Change the attached (current) image only where the team's notes ask. The image
    sent is always the clean copy (no logo, no slide text): asking the model to remove
    a logo or text makes it refuse (IMAGE_SAFETY)."""
    calm = " Keep the lower half simple and calm: text will be placed there." if slide else ""
    return (
        f"Edit the attached social media photo for {brand.name} ({asset.platform}). Change "
        f"only what the team asked for, following it exactly: “{feedback[:300]}”. Keep "
        "everything else the same: the composition, the scene and any product exactly as it "
        f"is (same shape, colours and packaging).{calm} {SAFETY}"
    )


def _why(exc: BaseException) -> str:
    """A plain reason for the team, from the model's error."""
    if not isinstance(exc, ImageError):
        return "an unexpected error"
    text = str(exc)
    if "SAFETY" in text or "PROHIBITED" in text or "BLOCKLIST" in text:
        return (
            "the image model's safety filter refused it; try different wording in your "
            "notes, or choose New scene"
        )
    return text


async def _month_count(session: Any, workspace_id: uuid.UUID, tz_name: str) -> int:
    local = datetime.now(UTC).astimezone(ZoneInfo(tz_name))
    start = datetime(local.year, local.month, 1, tzinfo=local.tzinfo).astimezone(UTC)
    n = await session.scalar(
        select(func.count())
        .select_from(LLMCall)
        .where(
            LLMCall.workspace_id == workspace_id,
            LLMCall.purpose == "image_generate",
            LLMCall.status == "ok",
            LLMCall.created_at >= start,
        )
    )
    return int(n or 0)


def image_limit(ws: Workspace | None) -> int:
    value = (ws.settings_json or {}).get("monthly_image_limit") if ws else None
    return int(value) if value is not None else get_settings().default_monthly_image_limit


async def _set_flags(content_id: uuid.UUID, **brief: Any) -> None:
    async with get_sessionmaker()() as s:
        asset = await s.get(ContentAsset, content_id)
        if asset:
            asset.brief = {
                **{k: v for k, v in (asset.brief or {}).items() if k not in brief},
                **{k: v for k, v in brief.items() if v is not None},
            }
            await s.commit()


async def illustrate(
    content_id: uuid.UUID,
    *,
    run_id: uuid.UUID | None = None,
    slot: int | None = None,
    node: str = "creative_asset",
    workspace_id: uuid.UUID | None = None,
    feedback: str | None = None,
    mode: str = "new",
) -> Outcome:
    """Make (or remake, for one `slot`) the post's images. `feedback` is the team's
    notes on what should change; `mode` "edit" changes the current image where the notes
    ask, "new" makes a fresh scene that follows them. Earlier versions are kept so they
    can be brought back. Never raises for image problems: the post keeps working and
    says what went wrong."""
    feedback = " ".join((feedback or "").split()) or None
    async with get_sessionmaker()() as s:
        asset = await s.get(ContentAsset, content_id)
        if (
            asset is None
            or asset.deleted_at is not None
            or (workspace_id is not None and asset.workspace_id != workspace_id)
        ):
            return Outcome(str(content_id), 0, "Post not found")
        brand = await s.get(Brand, asset.brand_id)
        ws = await s.get(Workspace, asset.workspace_id)
        rows = (
            await s.scalars(select(BrandAsset).where(BrandAsset.brand_id == asset.brand_id))
        ).all()
        guide = await s.scalar(
            select(BrandGuidelines)
            .where(BrandGuidelines.brand_id == asset.brand_id)
            .order_by(BrandGuidelines.version.desc())
            .limit(1)
        )
        used = await _month_count(s, asset.workspace_id, ws.timezone if ws else "UTC")
        limit = image_limit(ws)
    assert brand is not None
    products = [a for a in rows if a.kind == "product"]
    logo = next((a for a in rows if a.kind == "logo"), None)
    visual = brand.visual or {}
    colors = list(visual.get("colors") or [])
    tone = ((guide.voice or {}).get("tone") if guide else "") or ""
    slides: list[dict[str, Any]] | None = asset.current.get("slides") or None
    total = min(len(slides), MAX_SLIDES) if slides else 1
    slots = [slot] if slot is not None else list(range(total))
    slots = [i for i in slots if 0 <= i < total]
    if not slots:
        return Outcome(str(content_id), 0, "There is no such image to remake")

    reason = blocked_reason(
        " ".join(
            [asset.current.get("visual_brief", ""), feedback or ""]
            + [x.get("visual_note", "") for x in slides or []]
        )
    )
    if reason:
        await _set_flags(content_id, image_error=reason, image_pending=None)
        return Outcome(str(content_id), 0, reason)
    if used + len(slots) > limit:
        msg = f"Monthly image limit reached ({limit}). The owner can raise it in Settings → Usage."
        await _set_flags(content_id, image_error=msg, image_pending=None)
        return Outcome(str(content_id), 0, msg)

    product = _pick_product(asset, products)
    store = get_store()
    reference = await store.get(product.storage_key) if product else None
    logo_bytes = await store.get(logo.storage_key) if logo else None
    aspect = compose.PLATFORM_ASPECT.get(asset.platform, "1:1")
    size = compose.SIZES[aspect]
    model = get_image_model()
    gate = asyncio.Semaphore(CONCURRENCY)
    position = str(visual.get("logo_position") or "bottom-right")
    logo_size = int(visual.get("logo_size") or 14)
    current = {int(i["slot"]): i for i in asset.images or [] if "slot" in i}

    async def one(i: int) -> dict[str, Any]:
        slide = slides[i] if slides else None
        use_product = product if i == 0 else None
        now = current.get(i) if mode == "edit" and feedback else None
        if now is not None and not now.get("raw_key"):
            now = None  # no clean copy (an older image): a new scene that follows the notes
        if now is not None:
            # Change the current picture, sent without the logo and slide text.
            ref: bytes | None = await store.get(now["raw_key"])
            ref_mime: str | None = "image/jpeg"
            prompt = _edit_prompt(brand=brand, asset=asset, feedback=feedback or "", slide=slide)
        else:
            ref = reference if use_product else None
            ref_mime = use_product.mime_type if use_product else None
            prompt = _scene_prompt(
                brand=brand,
                tone=tone,
                colors=colors,
                asset=asset,
                product=use_product,
                slide=slide,
                index=i,
                total=total,
                feedback=feedback,
            )
        async with gate:
            try:
                res = await model.generate(
                    prompt=prompt, aspect=aspect, reference=ref, reference_mime=ref_mime
                )
            except ImageError as exc:
                await _log(asset.workspace_id, run_id, node, model.model_name, 0, 0, 0, str(exc))
                raise
        img = compose.fit(compose.load(res.data), size)
        image_id = uuid.uuid4().hex
        # The picture before logo and text, so a later "change this image" can use it.
        raw_key = f"content/{asset.workspace_id}/{asset.id}/{image_id}.raw.jpg"
        await store.put(raw_key, compose.to_jpeg(img), "image/jpeg")
        if slide is not None:
            img = compose.slide_text(
                img,
                heading=str(slide.get("heading") or ""),
                text=str(slide.get("text") or ""),
                number=f"{i + 1}/{total}",
                colors=colors,
            )
        if logo_bytes:
            # On slides the text band is at the bottom, so the logo goes top-left.
            img = compose.overlay_logo(
                img, logo_bytes, "top-left" if slide is not None else position, logo_size
            )
        key = f"content/{asset.workspace_id}/{asset.id}/{image_id}.jpg"
        await store.put(key, compose.to_jpeg(img), "image/jpeg")
        await _log(
            asset.workspace_id,
            run_id,
            node,
            res.model,
            res.tokens_in,
            res.tokens_out,
            res.latency_ms,
        )
        return {
            "id": image_id,
            "content_id": str(asset.id),
            "slot": i,
            "key": key,
            "raw_key": raw_key,
            "width": size[0],
            "height": size[1],
            "source": "ai_generated",
            "model": res.model,
            "prompt": prompt[:1500],
            "product_id": str(use_product.id) if use_product else None,
            "feedback": feedback,
            "mode": "edit" if now is not None else "new",
            "created_at": datetime.now(UTC).isoformat(),
        }

    results = await asyncio.gather(*(one(i) for i in slots), return_exceptions=True)
    made = [r for r in results if isinstance(r, dict)]
    failed = [r for r in results if isinstance(r, BaseException)]
    for exc in failed:
        if not isinstance(exc, ImageError):
            log.exception("image step failed", exc_info=exc)
    error = None
    if failed:
        why = _why(failed[0])
        error = (
            f"{len(failed)} of {len(slots)} images couldn't be made ({why}). Use Regenerate."
            if made
            else f"The image couldn't be made ({why}). Use Regenerate."
        )

    async with get_sessionmaker()() as s:
        fresh = await s.get(ContentAsset, content_id)
        if fresh is None:
            return Outcome(str(content_id), len(made), error)
        done = {m["slot"] for m in made}
        replaced = {i["slot"]: i for i in fresh.images or [] if i.get("slot") in done}
        keep = [i for i in fresh.images or [] if i.get("slot") not in done]
        old: list[dict[str, Any]] = []  # versions dropped past MAX_PREVIOUS
        for m in made:
            prev = replaced.get(m["slot"])
            if prev is None:
                continue
            earlier = [{k: v for k, v in prev.items() if k != "previous"}]
            earlier += list(prev.get("previous") or [])
            m["previous"], dropped = earlier[:MAX_PREVIOUS], earlier[MAX_PREVIOUS:]
            old += dropped
        fresh.images = sorted(keep + made, key=lambda i: i["slot"])
        brief = {
            k: v
            for k, v in (fresh.brief or {}).items()
            if k not in ("image_error", "image_pending")
        }
        if error:
            brief["image_error"] = error
        fresh.brief = brief
        fresh.updated_at = datetime.now(UTC)
        await s.commit()
    for i in old:  # versions no longer kept: their files aren't referenced any more
        for k in (i.get("key"), i.get("raw_key")):
            if not k:
                continue
            try:
                await store.delete(k)
            except Exception:  # a missing file must not break the step
                log.warning("could not delete an old image", extra={"key": k})
    return Outcome(str(content_id), len(made), error)


async def _log(
    workspace_id: uuid.UUID,
    run_id: uuid.UUID | None,
    node: str,
    model: str,
    tokens_in: int,
    tokens_out: int,
    latency_ms: int,
    error: str | None = None,
    version: str = PROMPT_VERSION,
) -> None:
    async with get_sessionmaker()() as s:
        s.add(
            LLMCall(
                workspace_id=workspace_id,
                run_id=run_id,
                node=node,
                purpose="image_generate",
                model=model,
                prompt_version=version,
                tokens_in=tokens_in,
                tokens_out=tokens_out,
                cost_usd=0 if error else get_settings().image_price_usd,
                latency_ms=latency_ms,
                status="error" if error else "ok",
                error=(error or None) and error[:500],
            )
        )
        await s.commit()


# ---------------- pictures for post ideas ----------------
def _idea_prompt(
    *, brand: Brand, tone: str, colors: list[str], idea: ContentIdea, product: BrandAsset | None
) -> str:
    look = idea.look or {}
    scene = str(look.get("scene") or "").strip() or idea.brief.split(". ")[0]
    if product:
        subject = (
            f"Keep the product in the attached photo exactly as it is ({product.name}: same "
            "shape, colours and packaging) and place it naturally as the hero of the scene."
        )
    else:
        subject = (
            f"The post is about: “{idea.title[:200]}”. Show what it is about "
            "realistically and clearly as the hero of the image, without brand names on it."
        )
    hues = f" Brand colours to echo in props and light: {', '.join(colors)}." if colors else ""
    mood = f" Mood: {tone}." if tone else ""
    space = IDEA_SPACE.get(str(look.get("style") or ""), "the lower third")
    return (
        f"A portrait Instagram photo for {brand.name}. {subject} Scene: {scene[:400]}.{hues}"
        f"{mood} Keep {space} simple and uncluttered: words will be placed there. {SAFETY}"
    )


async def illustrate_ideas(
    *, workspace_id: uuid.UUID, brand_id: uuid.UUID, run_id: uuid.UUID, node: str
) -> tuple[int, str | None]:
    """Draw a picture for each of this run's post ideas, best first, within the monthly
    image limit: the product photo as reference, no words in it (the page puts the idea's
    words and stickers on top). Returns how many were drawn and, if some weren't, why.
    Never raises for image problems: the ideas work without a picture."""
    async with get_sessionmaker()() as s:
        ideas = (
            await s.scalars(
                select(ContentIdea)
                .where(
                    ContentIdea.brand_id == brand_id,
                    ContentIdea.run_id == run_id,
                    ContentIdea.status == "new",
                    ContentIdea.picture_key.is_(None),
                    # A reel idea is only the idea (what to film, where, in what style):
                    # the owner films it, so there's no picture to draw.
                    ContentIdea.format != "reel",
                )
                .order_by(ContentIdea.rank)
            )
        ).all()
        if not ideas:
            return 0, None
        brand = await s.get(Brand, brand_id)
        ws = await s.get(Workspace, workspace_id)
        products = {
            a.id: a
            for a in (
                await s.scalars(
                    select(BrandAsset).where(
                        BrandAsset.brand_id == brand_id, BrandAsset.kind == "product"
                    )
                )
            ).all()
        }
        guide = await s.scalar(
            select(BrandGuidelines)
            .where(BrandGuidelines.brand_id == brand_id)
            .order_by(BrandGuidelines.version.desc())
            .limit(1)
        )
        used = await _month_count(s, workspace_id, ws.timezone if ws else "UTC")
        limit = image_limit(ws)
    if brand is None:
        return 0, None
    colors = list((brand.visual or {}).get("colors") or [])
    tone = ((guide.voice or {}).get("tone") if guide else "") or ""
    allowed = [
        i for i in ideas if not blocked_reason(f"{i.title} {(i.look or {}).get('scene', '')}")
    ]
    todo = allowed[: max(0, limit - used)]
    store = get_store()
    model = get_image_model()
    gate = asyncio.Semaphore(CONCURRENCY)
    photos: dict[uuid.UUID, bytes] = {}
    size = compose.SIZES["4:5"]

    async def one(idea: ContentIdea) -> tuple[uuid.UUID, str]:
        product = products.get(idea.product_id) if idea.product_id else None
        if product and product.id not in photos:
            photos[product.id] = await store.get(product.storage_key)
        prompt = _idea_prompt(brand=brand, tone=tone, colors=colors, idea=idea, product=product)
        async with gate:
            try:
                res = await model.generate(
                    prompt=prompt,
                    aspect="4:5",
                    reference=photos[product.id] if product else None,
                    reference_mime=product.mime_type if product else None,
                )
            except ImageError as exc:
                await _log(
                    workspace_id,
                    run_id,
                    node,
                    model.model_name,
                    0,
                    0,
                    0,
                    str(exc),
                    version=IDEA_PROMPT_VERSION,
                )
                raise
        img = compose.fit(compose.load(res.data), size)
        key = f"ideas/{workspace_id}/{idea.id}.jpg"
        await store.put(key, compose.to_jpeg(img), "image/jpeg")
        await _log(
            workspace_id,
            run_id,
            node,
            res.model,
            res.tokens_in,
            res.tokens_out,
            res.latency_ms,
            version=IDEA_PROMPT_VERSION,
        )
        return idea.id, key

    results = await asyncio.gather(*(one(i) for i in todo), return_exceptions=True)
    made = dict(r for r in results if isinstance(r, tuple))
    failed = [r for r in results if isinstance(r, BaseException)]
    for exc in failed:
        if not isinstance(exc, ImageError):
            log.exception("idea picture failed", exc_info=exc)
    if made:
        async with get_sessionmaker()() as s:
            for idea in (
                await s.scalars(select(ContentIdea).where(ContentIdea.id.in_(list(made))))
            ).all():
                idea.picture_key = made[idea.id]
            await s.commit()
    why: list[str] = []
    if failed:
        why.append(f"{len(failed)} couldn't be drawn ({_why(failed[0])})")
    if len(todo) < len(allowed):
        why.append(f"the monthly image limit ({limit}) was reached")
    return len(made), "; ".join(why) or None
