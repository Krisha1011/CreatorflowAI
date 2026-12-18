"""AI reel maker work done by the background worker: writing the script, then building
the reel (a picture and the AI voice for every scene, laid out as an edit list) and
asking for the usual render. See app.ai.reel_maker for the whole flow.

What was already made is kept between builds: a scene's voice is only made again when
its words or the voice change, and an AI picture only when that scene asks for a new one
(Swap picture), so a rebuild costs nothing but ffmpeg time.
"""

import contextlib
import hashlib
import io
import logging
import os
import tempfile
import uuid
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urljoin

from PIL import Image
from sqlalchemy import select

from app.ai import reel_maker as maker
from app.ai import stock, tts
from app.ai.images import creative
from app.ai.images.provider import ImageError, get_image_model
from app.ai.rag.retrieval import retrieve
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.storage import get_store
from app.modules.brands import autofill
from app.modules.brands.models import Brand, BrandAsset
from app.modules.brands.service import latest_guidelines
from app.modules.reels import jobs
from app.modules.reels.models import VideoProject
from app.modules.workspaces.models import Workspace
from app.video import render as ff
from app.video.probe import ClipInfo, VideoError

log = logging.getLogger(__name__)

SCRIPT_FAILED = "The AI couldn't write the script right now. Try again in a minute."
BUILD_FAILED = "Something went wrong while making the reel. Try again."
RESTARTED = "Making the reel stopped when the app restarted. Press Make reel again."
PAGE_TEXT_MAX = 6000
PAGE_IMAGE_MAX = 8 * 1024 * 1024
IMAGE_PROMPT_VERSION = "reel_maker_picture/v1"


def _size(path: str) -> int:
    return os.path.getsize(path)


def sig(*parts: Any) -> str:
    return hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()[:10]


async def _load(project_id: uuid.UUID) -> VideoProject | None:
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p is None or p.deleted_at is not None or p.kind != "ai":
            return None
        s.expunge(p)
        return p


async def _set_plan(project_id: uuid.UUID, **changes: Any) -> None:
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is not None:
            p.plan = {**(p.plan or {}), **changes}
            p.updated_at = datetime.now(UTC)
            await s.commit()


# ---------------- reading the linked page ----------------
async def read_page(url: str) -> dict[str, Any]:
    """The linked product page or blog post: its title, text and main picture."""
    if not url.lower().startswith(("http://", "https://")):
        url = "https://" + url
    body, ctype, final = await autofill.safe_get(url, max_bytes=autofill.PAGE_MAX)
    if "html" not in ctype and not body.lstrip()[:15].lower().startswith((b"<!doctype", b"<html")):
        raise autofill.BadSource("That link isn't a web page")
    page = autofill._Page()
    page.feed(body.decode("utf-8", errors="replace"))
    m = page.meta
    text = "\n".join(
        x
        for x in (
            m.get("og:title") or page.title.strip(),
            m.get("description") or m.get("og:description") or "",
            " ".join(page.text),
        )
        if x
    )
    image = m.get("og:image")
    return {
        "url": final,
        "title": (m.get("og:title") or page.title).strip()[:200],
        "text": text[:PAGE_TEXT_MAX],
        "image": urljoin(final, image) if image else None,
    }


# ---------------- 1. the script ----------------
async def photo_images(plan: dict[str, Any]) -> list[tuple[bytes, str]]:
    """The uploaded product photos (their small copies) for the AI to look at."""
    store = get_store()
    out: list[tuple[bytes, str]] = []
    for ph in plan.get("photos") or []:
        try:
            out.append((await store.get(ph.get("thumb") or ph["key"]), "image/jpeg"))
        except Exception:
            log.warning("an AI reel's product photo couldn't be read", exc_info=True)
    return out


async def write_script(project_id: uuid.UUID) -> str:
    p = await _load(project_id)
    if p is None:
        return "gone"
    plan = dict(p.plan or {})
    if plan.get("link") and not plan.get("page"):
        try:
            plan["page"] = await read_page(str(plan["link"]))
            plan["page_error"] = None
        except AppError as exc:
            plan["page_error"] = f"{exc.message} The script was written without it."
        except Exception:
            log.exception("reading an AI reel's link failed")
            plan["page_error"] = "That link couldn't be read. The script was written without it."
        await _set_plan(project_id, page=plan.get("page"), page_error=plan.get("page_error"))
    async with get_sessionmaker()() as s:
        brand = await s.get(Brand, p.brand_id)
        if brand is None:
            await _set_plan(project_id, script_status="failed", script_error="Brand not found")
            return "failed"
        s.expunge(brand)
        g = await latest_guidelines(s, p.workspace_id, p.brand_id)
        passages = (
            await retrieve(
                s,
                workspace_id=p.workspace_id,
                brand_id=p.brand_id,
                query=str(plan.get("prompt") or brand.name)[:500],
                k=5,
                exclude_flagged=True,
            )
            if p.use_documents is not False
            else []
        )
    images = await photo_images(plan)
    try:
        script, cost = await maker.write_script(
            workspace_id=p.workspace_id,
            brand=brand,
            g=g,
            plan=plan,
            passages=passages,
            images=images,
        )
    except maker.ScriptError as exc:
        await _set_plan(project_id, script_status="failed", script_error=str(exc))
        return "failed"
    except Exception:
        log.exception("AI reel script failed")
        await _set_plan(project_id, script_status="failed", script_error=SCRIPT_FAILED)
        return "failed"
    async with get_sessionmaker()() as s:
        row = await s.get(VideoProject, project_id, with_for_update=True)
        if row is None:
            return "gone"
        row.plan = {
            **(row.plan or {}),
            "script_status": "ready",
            "script_error": None,
            "title": script["title"],
            "hook": script["hook"],
            "scenes": script["scenes"],
            "caption": script["caption"],
            "model": script.get("model"),
            "cost_usd": round(float((row.plan or {}).get("cost_usd") or 0) + cost, 6),
        }
        if not row.title:
            row.title = script["title"]
        row.updated_at = datetime.now(UTC)
        await s.commit()
    return "ready"


# ---------------- 2. the build ----------------
def _turn(items: list[Any], index: int) -> list[Any]:
    """The items starting at a different one for each scene, so scenes vary."""
    n = len(items)
    return [items[(index + k) % n] for k in range(n)]


def candidates(
    scene: dict[str, Any],
    index: int,
    products: list[BrandAsset],
    page_image: str | None,
    stock_videos: list[dict[str, Any]],
    photos: list[dict[str, Any]] | None = None,
) -> list[tuple[str, Any]]:
    """Where a scene's picture can come from, best first. A scene about the product: the
    photos uploaded with this reel, the brand's own product photos, the linked page's
    picture. Then free stock videos; then (other scenes) the uploaded photos again, as
    they cost nothing; then a new AI picture, and a plain card in the brand's colours
    (always there)."""
    photos = photos or []
    out: list[tuple[str, Any]] = []
    if scene.get("product"):
        out += [("photo", ph) for ph in _turn(photos, index)]
        out += [("product", a) for a in _turn(products, index)]
        if page_image:
            out.append(("page", page_image))
    out += [("stock", v) for v in stock_videos]
    if not scene.get("product"):
        out += [("photo", ph) for ph in _turn(photos, index)]
    out.append(("ai", None))
    out.append(("card", None))
    return out


def card_picture(colors: list[str]) -> bytes:
    """A plain 9:16 picture: a soft blend of the brand's first two colours."""

    def rgb(c: str, fallback: tuple[int, int, int]) -> tuple[int, int, int]:
        c = c.strip().lstrip("#")
        try:
            r, g, b = (int(c[i : i + 2], 16) for i in (0, 2, 4))
            return (r, g, b)
        except (ValueError, IndexError):
            return fallback

    a = rgb(colors[0], (60, 40, 90)) if colors else (60, 40, 90)
    b = rgb(colors[1], (20, 20, 30)) if len(colors) > 1 else (20, 20, 30)
    top = Image.new("RGB", (1080, 1920), a)
    bottom = Image.new("RGB", (1080, 1920), b)
    mask = Image.linear_gradient("L").resize((1080, 1920))
    img = Image.composite(bottom, top, mask)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=90)
    return buf.getvalue()


def picture_prompt(scene: dict[str, Any], brand: Brand, style: str, colors: list[str]) -> str:
    look = {
        "bold": "bold, high contrast, dynamic",
        "clean": "clean, bright, minimal",
        "playful": "colourful, cheerful, playful",
    }.get(style, "")
    palette = f" Echo these colours in props and light: {', '.join(colors[:3])}." if colors else ""
    return (
        f"A vertical 9:16 photo for an Instagram Reel by {brand.name}. Scene: "
        f"{scene.get('visual') or scene.get('say')}. Mood: {look}.{palette} Keep the middle "
        f"of the picture calm: words will be placed over it. {creative.SAFETY}"
    )


class Builder:
    """Makes one AI reel's scenes in a temporary folder."""

    def __init__(self, p: VideoProject, brand: Brand, tmp: str) -> None:
        self.p = p
        self.plan = dict(p.plan or {})
        self.brand = brand
        self.tmp = tmp
        self.base = f"reels/{p.workspace_id}/{p.id}"
        self.store = get_store()
        self.cost = 0.0
        self.images_made = 0
        self.images_left = 0
        self.colors = list((brand.visual or {}).get("colors") or [])
        self.old_voices = {v["id"]: v for v in p.voices or []}

    async def voice(self, scene: dict[str, Any]) -> dict[str, Any]:
        """The scene's AI voice as an M4A in storage (made again only when its words or
        the voice changed)."""
        voice = str(self.plan.get("voice") or "female_clear")
        style = maker.STYLES.get(str(self.plan.get("style")), maker.STYLES["bold"])["voice"]
        voice_id = "ai" + sig(voice, style, scene["say"])
        if voice_id in self.old_voices:
            return self.old_voices[voice_id]
        engine = tts.get_tts()
        try:
            speech = await engine.speak(text=scene["say"], voice=voice, style=style)  # type: ignore[arg-type]
        except tts.TTSError as exc:
            await maker.log_call(
                self.p.workspace_id,
                purpose="reel_maker_voice",
                model=engine.model_name,
                prompt_version="reel_maker_voice/v1",
                error=str(exc),
            )
            raise
        cost = tts.cost_usd(speech)
        self.cost += cost
        await maker.log_call(
            self.p.workspace_id,
            purpose="reel_maker_voice",
            model=speech.model,
            prompt_version="reel_maker_voice/v1",
            tokens_in=speech.tokens_in,
            tokens_out=speech.tokens_out,
            cost_usd=cost,
            latency_ms=speech.latency_ms,
        )
        pcm = os.path.join(self.tmp, f"{voice_id}.pcm")
        out = os.path.join(self.tmp, f"{voice_id}.m4a")
        with open(pcm, "wb") as f:  # noqa: ASYNC230
            f.write(speech.pcm)
        await ff.run(ff.pcm_voice_command(pcm, out, tts.SAMPLE_RATE))
        key = f"{self.base}/voice-{voice_id}.m4a"
        await self.store.put_file(key, out, "audio/mp4")
        return {
            "id": voice_id,
            "name": f"AI voice: {scene['say'][:60]}",
            "key": key,
            "mime": "audio/mp4",
            "size": _size(out),
            "duration": round(speech.seconds, 3),
        }

    async def _ai_picture(self, scene: dict[str, Any], path: str) -> bool:
        if self.images_left <= 0:
            return False
        model = get_image_model()
        style = str(self.plan.get("style") or "bold")
        try:
            res = await model.generate(
                prompt=picture_prompt(scene, self.brand, style, self.colors), aspect="9:16"
            )
        except ImageError as exc:
            await maker.log_call(
                self.p.workspace_id,
                purpose="image_generate",
                model=model.model_name,
                prompt_version=IMAGE_PROMPT_VERSION,
                error=str(exc),
            )
            return False
        price = get_settings().image_price_usd
        self.cost += price
        self.images_made += 1
        self.images_left -= 1
        await maker.log_call(
            self.p.workspace_id,
            purpose="image_generate",
            model=res.model,
            prompt_version=IMAGE_PROMPT_VERSION,
            tokens_in=res.tokens_in,
            tokens_out=res.tokens_out,
            cost_usd=price,
            latency_ms=res.latency_ms,
        )
        with open(path, "wb") as f:  # noqa: ASYNC230
            f.write(res.data)
        # Kept, so a rebuild (or swapping back) doesn't pay for it again.
        key = f"{self.base}/ai-pic-{scene['id']}-{scene.get('pick', 0)}.png"
        await self.store.put_file(key, path, res.mime)
        scene["ai_picture"] = {"pick": scene.get("pick", 0), "key": key}
        return True

    async def picture(
        self, scene: dict[str, Any], index: int, products: list[BrandAsset]
    ) -> tuple[str, str, dict[str, Any]]:
        """(kind, local file, source info) for the scene's picture: the candidate its
        `pick` points at, moving on to the next one when that one can't be had."""
        if "stock" not in scene:
            scene["stock"] = [v.as_dict() for v in await stock.search(scene.get("search") or "")]
        page = (self.plan.get("page") or {}).get("image")
        photos = self.plan.get("photos") or []
        options = candidates(scene, index, products, page, scene["stock"], photos)
        start = int(scene.get("pick") or 0) % len(options)
        for k in range(len(options)):
            kind, ref = options[(start + k) % len(options)]
            path = os.path.join(self.tmp, f"src-{scene['id']}-{k}")
            try:
                if kind == "photo":
                    await self.store.download(ref["key"], path)
                    return kind, path, {"name": ref.get("name") or "Your product photo"}
                if kind == "product":
                    await self.store.download(ref.storage_key, path)
                    return kind, path, {"name": ref.name or "Product photo"}
                if kind == "page":
                    data, _, _ = await autofill.safe_get(ref, max_bytes=PAGE_IMAGE_MAX)
                    Image.open(io.BytesIO(data)).verify()
                    with open(path, "wb") as f:  # noqa: ASYNC230
                        f.write(data)
                    return kind, path, {"name": "Picture from the linked page"}
                if kind == "stock":
                    await stock.download(stock.StockVideo(**ref), path)
                    return (
                        kind,
                        path,
                        {
                            "name": f"Stock video by {ref['author'] or 'Pexels'}",
                            "page": ref["page"],
                        },
                    )
                if kind == "ai":
                    made = scene.get("ai_picture") or {}
                    if made.get("pick") == scene.get("pick", 0) and made.get("key"):
                        await self.store.download(made["key"], path)
                        return kind, path, {"name": "AI picture"}
                    if await self._ai_picture(scene, path):
                        return kind, path, {"name": "AI picture"}
                    continue
                with open(path, "wb") as f:  # noqa: ASYNC230
                    f.write(card_picture(self.colors))
                return "card", path, {"name": "Plain card in the brand's colours"}
            except Exception:
                log.warning("an AI reel scene's %s picture failed", kind, exc_info=True)
                continue
        raise VideoError("No picture could be found for a scene")

    async def clip(
        self, scene: dict[str, Any], index: int, seconds: float, products: list[BrandAsset]
    ) -> dict[str, Any]:
        """The scene's picture made into a silent 1080x1920 clip, a little longer than the
        scene (transitions play on past the cut)."""
        kind, src, source = await self.picture(scene, index, products)
        scene["source"] = {"kind": kind, **source}
        clip_id = uuid.uuid4().hex[:12]
        out = os.path.join(self.tmp, f"clip-{clip_id}.mp4")
        length = seconds + maker.CLIP_EXTRA
        if kind == "stock":
            await ff.run(ff.video_scene_command(src, length, out))
        else:
            motion = ff.MOTIONS[index % len(ff.MOTIONS)]
            fit = kind in ("photo", "product")  # show the whole product, not a crop
            await ff.run(ff.image_scene_command(src, length, out, motion, fit))
        with contextlib.suppress(FileNotFoundError):
            os.remove(src)
        key = f"{self.base}/raw-{clip_id}.mp4"
        await self.store.put_file(key, out, "video/mp4")
        info = ClipInfo(
            duration=round(length, 3),
            fps=float(ff.FPS),
            width=ff.W,
            height=ff.H,
            rotation=0,
            hdr=False,
            has_audio=False,
            codec="h264",
        )
        return {
            "id": clip_id,
            "name": f"Scene {index + 1}",
            "key": key,
            "size": _size(out),
            **info.as_dict(),
            "thumbs": 0,
        }


async def _image_room(workspace_id: uuid.UUID) -> int:
    """AI pictures this reel may make: the per-reel cap, within the month's image limit."""
    async with get_sessionmaker()() as s:
        ws = await s.get(Workspace, workspace_id)
        used = await creative._month_count(s, workspace_id, ws.timezone if ws else "UTC")
        left = creative.image_limit(ws) - used
    return max(0, min(get_settings().ai_reel_max_images, left))


async def build(project_id: uuid.UUID, user_id: uuid.UUID | None) -> str:
    p = await _load(project_id)
    if p is None:
        return "gone"
    plan = dict(p.plan or {})
    scenes = [dict(sc) for sc in plan.get("scenes") or []]
    language = str(plan.get("language") or "en")
    async with get_sessionmaker()() as s:
        brand = await s.get(Brand, p.brand_id)
        products = list(
            (
                await s.scalars(
                    select(BrandAsset)
                    .where(
                        BrandAsset.workspace_id == p.workspace_id,
                        BrandAsset.brand_id == p.brand_id,
                        BrandAsset.kind == "product",
                    )
                    .order_by(BrandAsset.created_at)
                )
            ).all()
        )
        if brand is not None:
            s.expunge(brand)
        for a in products:
            s.expunge(a)
    if brand is None or not scenes:
        await _fail(project_id, "There is no script to make a reel from.")
        return "failed"
    try:
        with tempfile.TemporaryDirectory(prefix="ai-reel-") as tmp:
            b = Builder(p, brand, tmp)
            b.images_left = await _image_room(p.workspace_id)
            voices: list[dict[str, Any]] = []
            clips: list[dict[str, Any]] = []
            made: list[maker.MadeScene] = []
            n = len(scenes)
            for i, scene in enumerate(scenes):
                await _set_plan(
                    project_id,
                    build_step=f"Scene {i + 1} of {n}: voice and picture",
                    build_progress=round(80 * i / n),
                )
                v = await b.voice(scene)
                seconds = maker.scene_seconds(v["duration"], last=i == n - 1)
                c = await b.clip(scene, i, seconds, products)
                voices.append(v)
                clips.append(c)
                made.append(
                    maker.MadeScene(
                        clip_id=c["id"],
                        voice_id=v["id"],
                        voice_seconds=float(v["duration"]),
                        subtitle=maker.subtitle_text(scene, language),
                        on_screen=str(scene.get("on_screen") or ""),
                    )
                )
            await _set_plan(project_id, build_step="Getting the scenes ready", build_progress=85)
            for c in clips:
                await jobs._make_preview(c, b.base, tmp)
            edit = maker.build_edit(
                made, hook=str(plan.get("hook") or ""), style=str(plan.get("style"))
            )
    except (tts.TTSError, VideoError) as exc:
        log.warning("AI reel build failed: %s", exc)
        await _fail(project_id, "The AI voice or a scene couldn't be made right now. Try again.")
        return "failed"
    except Exception:
        log.exception("AI reel build failed")
        await _fail(project_id, BUILD_FAILED)
        return "failed"
    async with get_sessionmaker()() as s:
        row = await s.get(VideoProject, project_id, with_for_update=True)
        if row is None:
            return "gone"
        keep = {c["key"] for c in clips} | {v["key"] for v in voices}
        stale = [
            k
            for k in [
                *(c.get("key") for c in row.clips or []),
                *(c.get("preview_key") for c in row.clips or []),
                *(
                    f"{b.base}/thumb-{c['id']}-{i}.jpg"
                    for c in row.clips or []
                    for i in range(int(c.get("thumbs") or 0))
                ),
                *(v.get("key") for v in row.voices or []),
            ]
            if k and k not in keep
        ]
        caption = dict(plan.get("caption") or {})
        row.clips = clips
        row.voices = voices
        row.edit = edit.model_dump(mode="json")
        row.ai = {
            "title": plan.get("title") or "",
            "has_speech": True,
            "hooks": [plan["hook"]] if plan.get("hook") else [],
            "caption": caption,
            "best_moments": [],
            "cover": None,
            "sources_used": [],
            "sources": [],
            "model": plan.get("model"),
        }
        row.ai_status, row.ai_error = "done", None
        row.status, row.error = "ready", None
        row.plan = {
            **(row.plan or {}),
            "scenes": scenes,
            "build_status": "done",
            "build_step": "",
            "build_progress": 100,
            "build_error": None,
            "built_at": datetime.now(UTC).isoformat(),
            "cost_usd": round(float((row.plan or {}).get("cost_usd") or 0) + b.cost, 6),
        }
        row.updated_at = datetime.now(UTC)
        await jobs.fill_empty_post(s, row)
        await s.commit()
    for k in stale:
        with contextlib.suppress(Exception):
            await get_store().delete(k)
    # Make the MP4 right away, like pressing Create reel in the editor.
    from app.modules.reels import service

    async with get_sessionmaker()() as s:
        try:
            await service.request_render(s, p.workspace_id, user_id or p.created_by, project_id)  # type: ignore[arg-type]
        except AppError as exc:
            await s.rollback()
            row = await s.get(VideoProject, project_id)
            if row is not None:
                row.render_error = exc.message
                await s.commit()
    return "done"


async def _fail(project_id: uuid.UUID, message: str) -> None:
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is None:
            return
        built = (p.plan or {}).get("built_at")
        p.status = "ready" if built and p.clips else "draft"
        p.plan = {
            **(p.plan or {}),
            "build_status": "failed",
            "build_step": "",
            "build_error": message,
        }
        p.updated_at = datetime.now(UTC)
        await s.commit()


async def recover() -> None:
    """Worker start: scripts or builds cut off by a restart are marked failed."""
    async with get_sessionmaker()() as s:
        rows = (
            await s.scalars(
                select(VideoProject).where(
                    VideoProject.kind == "ai", VideoProject.deleted_at.is_(None)
                )
            )
        ).all()
        for p in rows:
            plan = dict(p.plan or {})
            if plan.get("script_status") == "writing":
                plan.update(script_status="failed", script_error=RESTARTED)
            if plan.get("build_status") == "building":
                plan.update(build_status="failed", build_step="", build_error=RESTARTED)
                if p.status == "building":
                    p.status = "ready" if plan.get("built_at") and p.clips else "draft"
            p.plan = plan
        await s.commit()
