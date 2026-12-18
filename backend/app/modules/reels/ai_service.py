"""AI reel maker rules: the on/off switch, the monthly limits, checking the script the
person changed, and asking the worker for the script and the build."""

import contextlib
import io
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai import reel_maker as maker
from app.ai import stock, tts
from app.ai.images.compose import BadImage, clean_upload
from app.core.audit import audit
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.storage import get_store
from app.modules.brands.models import Brand
from app.modules.content.models import LLMCall
from app.modules.reels.models import VideoProject
from app.modules.reels.schemas import AIReelCreate, AIReelSettings, Choice, ScriptPatch
from app.modules.reels.service import _enqueue, get_project
from app.modules.workspaces.models import Workspace
from app.video.edit import EditList

OFF = AppError(
    403,
    "ai_reel_off",
    "AI reels are turned off. The owner can turn them on (AI_REEL_ENABLED) when ready.",
)
LANGUAGES = [
    Choice(id="en", label="English"),
    Choice(id="hi", label="Hindi"),
    Choice(id="hinglish", label="Hinglish"),
]
STYLES = [
    Choice(id="bold", label="Bold"),
    Choice(id="clean", label="Clean"),
    Choice(id="playful", label="Playful"),
]


PHOTO_SIDE = 1920  # a photo's longest side once saved (the reel is 1080x1920)
THUMB_SIDE = 480


@dataclass(frozen=True)
class Photo:
    """An uploaded product photo, checked and ready to save."""

    name: str
    data: bytes
    thumb: bytes


def _jpeg(img: Image.Image, side: int) -> bytes:
    img = img.copy()
    img.thumbnail((side, side), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=88, optimize=True)
    return buf.getvalue()


def clean_photo(name: str, data: bytes) -> Photo:
    """Check a product photo's real type, turn it the right way up, drop its metadata
    (EXIF can carry where it was taken) and save it as a JPEG; a see-through background
    becomes white, the way product photos usually look."""
    try:
        img: Image.Image = Image.open(io.BytesIO(clean_upload(data).data))
        img.load()
    except BadImage as exc:
        raise AppError(415, "unsupported_file", f"{name}: {exc}") from exc
    if img.mode in ("RGBA", "LA", "P"):
        rgba = img.convert("RGBA")
        flat = Image.new("RGB", rgba.size, (255, 255, 255))
        flat.paste(rgba, mask=rgba.getchannel("A"))
        img = flat
    img = img.convert("RGB")
    return Photo(name=name, data=_jpeg(img, PHOTO_SIDE), thumb=_jpeg(img, THUMB_SIDE))


def _check_on() -> None:
    if not get_settings().ai_reel_enabled:
        raise OFF


async def _month_start(session: AsyncSession, workspace_id: uuid.UUID) -> datetime:
    ws = await session.get(Workspace, workspace_id)
    local = datetime.now(UTC).astimezone(ZoneInfo(ws.timezone if ws else "UTC"))
    return datetime(local.year, local.month, 1, tzinfo=local.tzinfo).astimezone(UTC)


async def used_this_month(session: AsyncSession, workspace_id: uuid.UUID) -> int:
    start = await _month_start(session, workspace_id)
    n = await session.scalar(
        select(func.count())
        .select_from(VideoProject)
        .where(
            VideoProject.workspace_id == workspace_id,
            VideoProject.kind == "ai",
            VideoProject.created_at >= start,
        )
    )
    return int(n or 0)


async def spent_this_month(session: AsyncSession, workspace_id: uuid.UUID) -> float:
    start = await _month_start(session, workspace_id)
    total = await session.scalar(
        select(func.coalesce(func.sum(LLMCall.cost_usd), 0)).where(
            LLMCall.workspace_id == workspace_id, LLMCall.created_at >= start
        )
    )
    return float(total or 0)


async def _check_budget(session: AsyncSession, workspace_id: uuid.UUID) -> None:
    """Stop before spending once the month's AI spend has reached the budget."""
    s = get_settings()
    if not s.ai_reel_respect_budget:
        return
    if await spent_this_month(session, workspace_id) >= s.monthly_llm_budget_usd:
        raise AppError(
            409,
            "ai_budget",
            f"This month's AI budget (${s.monthly_llm_budget_usd:g}) is used up, so no "
            "new AI reels can be made until next month.",
        )


async def settings_read(session: AsyncSession, workspace_id: uuid.UUID) -> AIReelSettings:
    s = get_settings()
    return AIReelSettings(
        enabled=s.ai_reel_enabled,
        stock_videos=stock.available(),
        max_photos=s.ai_reel_max_photos,
        monthly_limit=s.ai_reel_monthly_limit,
        used_this_month=await used_this_month(session, workspace_id),
        voices=[Choice(id=k, label=v[1]) for k, v in tts.VOICES.items()],
        languages=LANGUAGES,
        styles=STYLES,
        lengths=list(maker.LENGTHS),
    )


async def get_ai(
    session: AsyncSession, workspace_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    p = await get_project(session, workspace_id, project_id)
    if p.kind != "ai":
        raise AppError(404, "not_found", "AI reel not found")
    return p


def _busy(p: VideoProject) -> None:
    plan = p.plan or {}
    if plan.get("script_status") == "writing":
        raise AppError(409, "writing", "Wait until the script is written")
    if plan.get("build_status") == "building" or p.status == "building":
        raise AppError(409, "building", "Wait until the reel is made")
    if p.render_status in ("queued", "rendering"):
        raise AppError(409, "rendering", "Wait until the reel is made")
    if p.raw_deleted_at is not None:
        raise AppError(409, "raw_deleted", "This reel was posted, so it can't change")


async def create(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    data: AIReelCreate,
    photos: list[Photo] | None = None,
) -> VideoProject:
    """A new AI reel from the person's description and (optionally) photos of their
    product: the AI looks at the photos while writing, and the product scenes show them."""
    _check_on()
    photos = photos or []
    if len(photos) > get_settings().ai_reel_max_photos:
        raise AppError(
            422, "too_many_photos", f"Add up to {get_settings().ai_reel_max_photos} photos"
        )
    brand = await session.scalar(
        select(Brand).where(Brand.id == data.brand_id, Brand.workspace_id == workspace_id)
    )
    if not brand:
        raise AppError(404, "not_found", "Brand not found")
    limit = get_settings().ai_reel_monthly_limit
    if await used_this_month(session, workspace_id) >= limit:
        raise AppError(409, "ai_reel_limit", f"Monthly AI reel limit reached ({limit}).")
    await _check_budget(session, workspace_id)
    link = (data.link or "").strip() or None
    p = VideoProject(
        workspace_id=workspace_id,
        brand_id=data.brand_id,
        created_by=user_id,
        title="",
        kind="ai",
        use_documents=data.use_documents,
        status="draft",
        clips=[],
        edit=EditList().model_dump(mode="json"),
        ai={},
        ai_status="off",
        output_meta={},
        plan={
            "prompt": data.prompt.strip(),
            "link": link,
            "photos": [],
            "seconds": data.seconds,
            "voice": data.voice,
            "language": data.language,
            "style": data.style,
            "script_status": "writing",
            "build_status": "idle",
            "cost_usd": 0.0,
        },
    )
    session.add(p)
    await session.flush()
    store = get_store()
    saved: list[dict[str, Any]] = []
    try:
        for ph in photos:
            photo_id = uuid.uuid4().hex[:12]
            base = f"reels/{workspace_id}/{p.id}/photo-{photo_id}"
            await store.put(f"{base}.jpg", ph.data, "image/jpeg")
            saved.append({"id": photo_id, "name": ph.name, "key": f"{base}.jpg"})
            await store.put(f"{base}-thumb.jpg", ph.thumb, "image/jpeg")
            saved[-1]["thumb"] = f"{base}-thumb.jpg"
    except Exception:
        for item in saved:
            for key in (item.get("key"), item.get("thumb")):
                if key:
                    with contextlib.suppress(Exception):
                        await store.delete(key)
        raise
    p.plan = {**(p.plan or {}), "photos": saved}
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="create",
        entity="ai_reel",
        entity_id=p.id,
        diff={"seconds": data.seconds, "link": bool(link), "photos": len(saved)},
    )
    await session.commit()
    await _enqueue("ai_reel_script_job", str(p.id))
    await session.refresh(p)
    return p


async def rewrite_script(
    session: AsyncSession, workspace_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    """A new script from the same request (the made reel stays until it's made again)."""
    _check_on()
    p = await get_ai(session, workspace_id, project_id)
    _busy(p)
    await _check_budget(session, workspace_id)
    p.plan = {**(p.plan or {}), "script_status": "writing", "script_error": None}
    await session.commit()
    await _enqueue("ai_reel_script_job", str(p.id))
    await session.refresh(p)
    return p


def merge_scenes(old: list[dict[str, Any]], new: list[Any]) -> list[dict[str, Any]]:
    """The person's scenes, keeping what was already made for a scene they kept (its
    picture choice, stock search results and AI picture) unless they changed what it
    shows."""
    by_id = {sc["id"]: sc for sc in old}
    out: list[dict[str, Any]] = []
    for sc in new:
        fields = {
            "say": " ".join(sc.say.split()),
            "say_roman": " ".join(sc.say_roman.split()),
            "on_screen": " ".join(sc.on_screen.split()),
            "visual": " ".join(sc.visual.split()),
            "search": " ".join(sc.search.split()),
            "product": sc.product,
        }
        before = by_id.get(sc.id or "")
        if before is None:
            out.append(maker.new_scene(**fields))
            continue
        kept = {**before, **fields}
        if fields["search"] != before.get("search"):
            kept.pop("stock", None)
        if fields["visual"] != before.get("visual"):
            kept.pop("ai_picture", None)
        out.append(kept)
    return out


async def edit_script(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    project_id: uuid.UUID,
    data: ScriptPatch,
) -> VideoProject:
    p = await get_ai(session, workspace_id, project_id)
    _busy(p)
    plan = dict(p.plan or {})
    if plan.get("script_status") != "ready":
        raise AppError(409, "no_script", "There is no script yet")
    if data.title is not None:
        plan["title"] = " ".join(data.title.split())
        p.title = plan["title"][:200]
    if data.hook is not None:
        plan["hook"] = " ".join(data.hook.split())
    if data.scenes is not None:
        plan["scenes"] = merge_scenes(plan.get("scenes") or [], data.scenes)
        if plan["scenes"]:
            plan["scenes"][0]["on_screen"] = ""
    if data.caption is not None:
        plan["caption"] = data.caption.model_dump(mode="json")
    if data.voice is not None:
        plan["voice"] = data.voice
    if data.style is not None:
        plan["style"] = data.style
    p.plan = plan
    p.updated_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(p)
    return p


async def build(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    """Make (or make again) the reel from its script. Changes made in the Reel editor are
    replaced by the new build."""
    _check_on()
    p = await get_ai(session, workspace_id, project_id)
    _busy(p)
    if (p.plan or {}).get("script_status") != "ready":
        raise AppError(409, "no_script", "Write the script first")
    await _check_budget(session, workspace_id)
    p.status = "building"
    p.plan = {
        **(p.plan or {}),
        "build_status": "building",
        "build_step": "Starting",
        "build_progress": 0,
        "build_error": None,
    }
    p.render_error = None
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="build",
        entity="ai_reel",
        entity_id=p.id,
        diff={"scenes": len((p.plan or {}).get("scenes") or [])},
    )
    await session.commit()
    try:
        await _enqueue("ai_reel_build_job", str(p.id), str(user_id))
    except AppError:
        p.status = "ready" if p.clips else "draft"
        p.plan = {**(p.plan or {}), "build_status": "idle", "build_step": ""}
        await session.commit()
        raise
    await session.refresh(p)
    return p


async def swap_picture(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    project_id: uuid.UUID,
    scene_id: str,
) -> VideoProject:
    """Give one scene its next picture and make the reel again (the voice is kept)."""
    _check_on()
    p = await get_ai(session, workspace_id, project_id)
    _busy(p)
    plan = dict(p.plan or {})
    scenes = [dict(sc) for sc in plan.get("scenes") or []]
    scene = next((sc for sc in scenes if sc["id"] == scene_id), None)
    if scene is None:
        raise AppError(404, "not_found", "Scene not found")
    scene["pick"] = int(scene.get("pick") or 0) + 1
    p.plan = {**plan, "scenes": scenes}
    await session.commit()
    return await build(session, workspace_id, user_id, project_id)
