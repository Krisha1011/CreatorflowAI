"""Reel editor work done by the background worker: preview copies and thumbnails, the AI
suggestions, the final render (one at a time) and clearing raw uploads after posting."""

import asyncio
import contextlib
import logging
import os
import tempfile
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import select

from app.ai import reels as reels_ai
from app.ai.guardrails.content_checks import BrandRules, validate_draft
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.core.storage import get_store
from app.modules.brands.service import latest_guidelines
from app.modules.competitors import insight_service
from app.modules.content.models import ContentAsset, ContentStatusHistory, ContentVersion
from app.modules.content.service import set_status
from app.modules.reels.models import VideoProject
from app.modules.reels.schemas import Caption, caption_payload
from app.video import render as ff
from app.video.edit import (
    Cut,
    EditList,
    Segment,
    Voiceover,
    cutaway_windows,
    picture_plan,
    subtitle_windows,
)
from app.video.probe import ClipInfo, VideoError, probe

log = logging.getLogger(__name__)

RENDER_LOCK = "reel-render-lock"
AUTHOR = "Reel editor"
RESTARTED = "The reel stopped being made when the app restarted. Press Create reel again."
FAILED = "Something went wrong while making the reel. Try again."


def info_of(clip: dict[str, Any]) -> ClipInfo:
    return ClipInfo(
        duration=float(clip.get("duration") or 0),
        fps=float(clip.get("fps") or 0),
        width=int(clip.get("width") or 0),
        height=int(clip.get("height") or 0),
        rotation=int(clip.get("rotation") or 0),
        hdr=bool(clip.get("hdr")),
        has_audio=bool(clip.get("has_audio", True)),
        codec=str(clip.get("codec") or ""),
    )


def default_edit(clips: list[dict[str, Any]]) -> EditList:
    """The timeline when editing starts: every clip once, whole, in upload order."""
    return EditList(
        segments=[
            Segment(id=f"s{i}", clip_id=c["id"], start=0, end=float(c["duration"]))
            for i, c in enumerate(clips, 1)
        ]
    )


def timeline_time(edit: EditList, clip_id: str, t: float) -> float | None:
    """Where a moment of a clip lands in the finished reel (None if it was cut out)."""
    at = 0.0
    for seg in edit.segments:
        if seg.clip_id == clip_id and seg.start <= t <= seg.end:
            return at + (t - seg.start) / seg.speed
        at += seg.length
    return None


def _ext(key: str) -> str:
    return os.path.splitext(key)[1] or ".mp4"


async def _update(project_id: uuid.UUID, **fields: Any) -> None:
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p:
            for k, v in fields.items():
                setattr(p, k, v)
            await s.commit()


# ---------------- preview copies + thumbnails ----------------
async def _make_preview(c: dict[str, Any], base: str, tmp: str) -> None:
    """The small preview copy and the timeline thumbnails of one clip (sets preview_key
    and thumbs on `c`)."""
    store = get_store()
    raw = os.path.join(tmp, f"raw-{c['id']}{_ext(c['key'])}")
    await store.download(c["key"], raw)
    info = info_of(c)
    prev = os.path.join(tmp, f"preview-{c['id']}.mp4")
    await ff.run(ff.preview_command(raw, info, prev))
    os.remove(raw)
    await store.put_file(f"{base}/preview-{c['id']}.mp4", prev, "video/mp4")
    pattern = os.path.join(tmp, f"th-{c['id']}-%02d.jpg")
    await ff.run(ff.thumbs_command(prev, info.duration, pattern))
    names = sorted(n for n in os.listdir(tmp) if n.startswith(f"th-{c['id']}-"))
    for i, n in enumerate(names):
        await store.put_file(f"{base}/thumb-{c['id']}-{i}.jpg", os.path.join(tmp, n), "image/jpeg")
        os.remove(os.path.join(tmp, n))
    os.remove(prev)
    c["preview_key"] = f"{base}/preview-{c['id']}.mp4"
    c["thumbs"] = len(names)


async def prepare(project_id: uuid.UUID) -> str:
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p is None or p.deleted_at is not None:
            return "gone"
        clips = [dict(c) for c in p.clips or []]
        base = f"reels/{p.workspace_id}/{p.id}"
    try:
        with tempfile.TemporaryDirectory(prefix="reel-prep-") as tmp:
            for c in clips:
                if not c.get("preview_key"):
                    await _make_preview(c, base, tmp)
    except VideoError as exc:
        await _update(project_id, status="failed", error=str(exc))
        return "failed"
    except Exception:
        log.exception("reel prepare failed")
        await _update(
            project_id,
            status="failed",
            error="The videos couldn't be prepared. Try again, or try other clips.",
        )
        return "failed"
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is None:
            return "gone"
        p.clips = clips
        edit = EditList.model_validate(p.edit or {})
        if not edit.segments:
            p.edit = default_edit(clips).model_dump(mode="json")
        p.status, p.error = "ready", None
        p.updated_at = datetime.now(UTC)
        await s.commit()
    await run_ai(project_id)
    return "ready"


ADD_FAILED = "{name} couldn't be added. Try again, or try another video."


async def add_clips(project_id: uuid.UUID) -> str:
    """Clips uploaded while editing: make their previews, then put each one, whole, at
    the end of the timeline. The reel stays open; a clip that can't be read is taken
    out again and `error` says which (the edit and the other clips are kept)."""
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p is None or p.deleted_at is not None or p.status != "ready":
            return "skipped"
        new = [dict(c) for c in p.clips or [] if not c.get("preview_key")]
        base = f"reels/{p.workspace_id}/{p.id}"
    done: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="reel-add-") as tmp:
        for c in new:
            try:
                await _make_preview(c, base, tmp)
                done.append(c)
            except Exception:
                log.exception("adding a clip to a reel failed")
                failed.append(c)
    async with get_sessionmaker()() as s:
        # Under a lock: the person keeps editing (and saving) meanwhile.
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is None:
            return "gone"
        made = {c["id"]: c for c in done}
        gone = {c["id"] for c in failed}
        p.clips = [made.get(c["id"], c) for c in p.clips or [] if c["id"] not in gone]
        edit = EditList.model_validate(p.edit or {})
        room = 60 - len(edit.segments)  # EditList.segments holds 60 at most
        added = [
            Segment(id=f"seg-{c['id']}", clip_id=c["id"], start=0, end=float(c["duration"]))
            for c in done[: max(0, room)]
            if float(c.get("duration") or 0) >= 0.2
        ]
        p.edit = edit.model_copy(update={"segments": [*edit.segments, *added]}).model_dump(
            mode="json"
        )
        p.error = (
            ADD_FAILED.format(name=", ".join(c.get("name") or "A clip" for c in failed))
            if failed
            else None
        )
        p.updated_at = datetime.now(UTC)
        await s.commit()
    for c in failed:
        with contextlib.suppress(Exception):
            await get_store().delete(c["key"])
    return "failed" if failed and not done else "done"


# ---------------- AI suggestions ----------------
async def run_ai(project_id: uuid.UUID) -> str:
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p is None or p.status != "ready":
            return "skipped"
        p.ai_status, p.ai_error = "running", None
        await s.commit()
        clips = [dict(c) for c in p.clips or []]
        ws, brand = p.workspace_id, p.brand_id
        use_documents = p.use_documents is not False
    store = get_store()
    try:
        with tempfile.TemporaryDirectory(prefix="reel-ai-") as tmp:
            videos = []
            for i, c in enumerate(clips, 1):
                path = os.path.join(tmp, f"clip-{i}.mp4")
                await store.download(c["preview_key"], path)
                videos.append(reels_ai.VideoInput(path=path, mime="video/mp4", label=f"Clip {i}"))
            out = await reels_ai.analyse(
                workspace_id=ws,
                brand_id=brand,
                clips=clips,
                videos=videos,
                use_documents=use_documents,
            )
    except reels_ai.ReelAIError as exc:
        await _update(project_id, ai_status="failed", ai_error=str(exc))
        return "failed"
    except Exception:
        log.exception("reel AI failed")
        await _update(
            project_id,
            ai_status="failed",
            ai_error="The AI couldn't look at the video right now. Try again in a minute.",
        )
        return "failed"
    async with get_sessionmaker()() as s:
        # Re-read under a lock: the person may have saved edits while the AI worked.
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is None:
            return "gone"
        p.ai = out
        edit = EditList.model_validate(p.edit or {})
        changes: dict[str, Any] = {}
        if not edit.hook.text and out["hooks"]:
            changes["hook"] = edit.hook.model_copy(update={"text": out["hooks"][0]})
        if edit.cover_time is None and out.get("cover"):
            at = timeline_time(edit, out["cover"]["clip_id"], out["cover"]["time"])
            if at is not None:
                changes["cover_time"] = round(at, 2)
        if changes:
            p.edit = edit.model_copy(update=changes).model_dump(mode="json")
        if not p.title and out.get("title"):
            p.title = out["title"]
        p.ai_status, p.ai_error = "done", None
        await fill_empty_post(s, p)
        await s.commit()
    return "done"


# ---------------- subtitles ----------------
SUBS_FAILED = "The AI couldn't listen to the video right now. Try again in a minute."


async def run_subtitles(project_id: uuid.UUID) -> str:
    """The AI writes what is said as timed lines (clip time). They replace any lines made
    before and turn subtitles on; the look the person picked is kept."""
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p is None or p.deleted_at is not None or p.status != "ready":
            return "skipped"
        clips = [dict(c) for c in p.clips or []]
        ws = p.workspace_id
    store = get_store()
    try:
        with tempfile.TemporaryDirectory(prefix="reel-subs-") as tmp:
            videos = []
            for i, c in enumerate(clips, 1):
                path = os.path.join(tmp, f"clip-{i}.mp4")
                await store.download(c["preview_key"], path)
                videos.append(reels_ai.VideoInput(path=path, mime="video/mp4", label=f"Clip {i}"))
            lines = await reels_ai.transcribe(workspace_id=ws, clips=clips, videos=videos)
    except reels_ai.ReelAIError as exc:
        await _update(project_id, subs_status="failed", subs_error=str(exc))
        return "failed"
    except Exception:
        log.exception("reel subtitles failed")
        await _update(project_id, subs_status="failed", subs_error=SUBS_FAILED)
        return "failed"
    async with get_sessionmaker()() as s:
        # Re-read under a lock: the person may have saved edits meanwhile.
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is None:
            return "gone"
        if not lines:
            p.subs_status = "failed"
            p.subs_error = "No speech was heard in these clips, so there is nothing to subtitle."
            await s.commit()
            return "empty"
        edit = EditList.model_validate(p.edit or {})
        subs = {**edit.subtitles.model_dump(mode="json"), "on": True, "lines": lines}
        p.edit = EditList.model_validate(
            {**edit.model_dump(mode="json"), "subtitles": subs}
        ).model_dump(mode="json")
        p.subs_status, p.subs_error = "done", None
        p.updated_at = datetime.now(UTC)
        await s.commit()
    return "done"


# ---------------- the final render ----------------
class _Progress:
    """Writes progress to the project now and then (not on every ffmpeg line)."""

    def __init__(self, project_id: uuid.UUID) -> None:
        self.project_id = project_id
        self.last_pct = -1
        self.last_at = 0.0

    async def set(self, pct: float) -> None:
        n = max(1, min(99, int(pct)))
        if n - self.last_pct < 2 and time.monotonic() - self.last_at < 3:
            return
        self.last_pct, self.last_at = n, time.monotonic()
        await _update(self.project_id, render_progress=n)


async def render(project_id: uuid.UUID, user_id: uuid.UUID | None, redis: Any = None) -> str:
    """Make the finished reel. A Redis lock keeps it to one render at a time."""
    lock = redis.lock(RENDER_LOCK, timeout=3600, blocking_timeout=3600) if redis else None
    if lock is not None and not await lock.acquire():
        await _update(project_id, render_status="failed", render_error=FAILED)
        return "busy"
    try:
        return await _render(project_id, user_id)
    finally:
        if lock is not None:
            with contextlib.suppress(Exception):
                await lock.release()


async def _render(project_id: uuid.UUID, user_id: uuid.UUID | None) -> str:
    s_ = get_settings()
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p is None or p.deleted_at is not None or p.render_status != "queued":
            return "skipped"
        p.render_status, p.render_progress = "rendering", 1
        await s.commit()
        edit = EditList.model_validate(p.edit or {})
        clips = {c["id"]: dict(c) for c in p.clips or []}
        ai = dict(p.ai or {})
        base = f"reels/{p.workspace_id}/{p.id}"
        version = int((p.output_meta or {}).get("version") or 0) + 1
        old = [k for k in (p.output_key, p.cover_key) if k]
        song = dict(p.music) if p.music and edit.music.on else None
        voices = {v["id"]: dict(v) for v in p.voices or []}
    store = get_store()
    progress = _Progress(project_id)
    total = edit.length
    try:
        with tempfile.TemporaryDirectory(prefix="reel-render-") as tmp:
            # With cutaways, the picture follows the picture plan and the sound is made
            # apart from the main pieces, so a voice carries on under a cutaway. Still one
            # video decoded at a time.
            windows = cutaway_windows(edit)
            raws: dict[str, str] = {}
            used = [seg.clip_id for seg in edit.segments] + [c.clip_id for _a, _b, c in windows]
            for clip_id in used:
                if clip_id not in raws:
                    c = clips[clip_id]
                    raws[clip_id] = os.path.join(tmp, f"raw-{c['id']}{_ext(c['key'])}")
                    await store.download(c["key"], raws[clip_id])

            def as_piece(cut: Cut) -> ff.Piece:
                return ff.Piece(
                    segment=cut,
                    path=raws[cut.clip_id],
                    info=info_of(clips[cut.clip_id]),
                    tail=as_piece(cut.tail) if cut.tail else None,  # a transition's outgoing clip
                )

            pieces = [as_piece(cut) for cut in picture_plan(edit)]
            picture_share = 55 if windows else 70  # of the progress bar
            parts: list[str] = []
            done = 0.0
            for i, piece in enumerate(pieces):
                out = os.path.join(tmp, f"part-{i:03d}.mkv")
                length = piece.segment.length
                start = done

                async def step(f: float, start: float = start, length: float = length) -> None:
                    await progress.set(picture_share * (start + f * length) / total)

                await ff.run(
                    ff.segment_command(
                        piece, edit, out, s_.reel_render_threads, "video" if windows else "both"
                    ),
                    seconds=length,
                    on_progress=step,
                )
                parts.append(out)
                done += length
            sounds: list[str] = []
            if windows:
                for i, seg in enumerate(edit.segments):
                    out = os.path.join(tmp, f"sound-{i:03d}.wav")
                    piece = ff.Piece(
                        segment=seg, path=raws[seg.clip_id], info=info_of(clips[seg.clip_id])
                    )
                    await ff.run(
                        ff.segment_command(piece, edit, out, s_.reel_render_threads, "audio")
                    )
                    sounds.append(out)
                    await progress.set(55 + 15 * (i + 1) / len(edit.segments))
            for path in raws.values():
                os.remove(path)
            list_file = os.path.join(tmp, "parts.txt")
            await asyncio.to_thread(
                Path(list_file).write_text, ff.concat_list(parts), encoding="utf-8"
            )
            audio_list = None
            if sounds:
                audio_list = os.path.join(tmp, "sounds.txt")
                await asyncio.to_thread(
                    Path(audio_list).write_text, ff.concat_list(sounds), encoding="utf-8"
                )
            hook_file = None
            if edit.hook.on and edit.hook.text.strip():
                hook_file = os.path.join(tmp, "hook.txt")
                await asyncio.to_thread(
                    Path(hook_file).write_text,
                    ff.wrap_hook(edit.hook.text, edit.hook),
                    encoding="utf-8",
                )
            text_files: list[str | None] = []
            for i, item in enumerate(edit.texts):
                if not item.text.strip():
                    text_files.append(None)
                    continue
                text_file = os.path.join(tmp, f"text-{i:02d}.txt")
                text_files.append(text_file)
                await asyncio.to_thread(
                    Path(text_file).write_text, ff.wrap_hook(item.text, item), encoding="utf-8"
                )
            subtitle_files: list[str] = []
            for i, (_a, _b, words) in enumerate(subtitle_windows(edit)):
                sub_file = os.path.join(tmp, f"sub-{i:03d}.txt")
                subtitle_files.append(sub_file)
                await asyncio.to_thread(
                    Path(sub_file).write_text,
                    ff.wrap_hook(words, edit.subtitles),
                    encoding="utf-8",
                )
            music_file = None
            if song:
                music_file = os.path.join(tmp, f"music{_ext(song['key'])}")
                await store.download(song["key"], music_file)
            voice_files: list[tuple[str, Voiceover, float]] = []
            for vo in edit.voiceovers:
                v = voices.get(vo.id)
                if v is None or vo.at >= total:
                    continue
                path = os.path.join(tmp, f"voice-{len(voice_files)}.m4a")
                await store.download(v["key"], path)
                voice_files.append((path, vo, float(v["duration"])))
            final = os.path.join(tmp, "reel.mp4")

            async def last(f: float) -> None:
                await progress.set(70 + 28 * f)

            await ff.run(
                ff.final_command(
                    list_file,
                    edit,
                    final,
                    hook_file,
                    s_.reel_render_threads,
                    audio_list=audio_list,
                    text_files=text_files,
                    subtitle_files=subtitle_files,
                    music_file=music_file,
                    voice_files=voice_files,
                    seconds=total,
                ),
                seconds=total,
                on_progress=last,
            )
            for path in parts + sounds:
                os.remove(path)
            made = await probe(final)
            cover_at = edit.cover_time
            if cover_at is None and ai.get("cover"):
                cover_at = timeline_time(edit, ai["cover"]["clip_id"], ai["cover"]["time"])
            if cover_at is None:
                cover_at = min(1.0, made.duration / 2)
            cover_at = max(0.0, min(cover_at, made.duration - 0.1))
            cover = os.path.join(tmp, "cover.jpg")
            await ff.run(ff.cover_command(final, cover_at, cover))
            out_key, cover_key = f"{base}/reel-v{version}.mp4", f"{base}/cover-v{version}.jpg"
            await store.put_file(out_key, final, "video/mp4")
            await store.put_file(cover_key, cover, "image/jpeg")
            size = await asyncio.to_thread(os.path.getsize, final)
    except VideoError as exc:
        await _update(project_id, render_status="failed", render_error=str(exc), render_progress=0)
        return "failed"
    except Exception:
        log.exception("reel render failed")
        await _update(project_id, render_status="failed", render_error=FAILED, render_progress=0)
        return "failed"
    now = datetime.now(UTC)
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is None:
            return "gone"
        p.output_key, p.cover_key = out_key, cover_key
        p.output_meta = {
            "version": version,
            "duration": round(made.duration, 2),
            "size": size,
            "width": made.width,
            "height": made.height,
            "cover_time": round(cover_at, 2),
        }
        p.rendered_at = now
        p.first_rendered_at = p.first_rendered_at or now
        p.render_status, p.render_progress, p.render_error = "done", 100, None
        await attach_to_content(s, p, user_id)
        await s.commit()
    for k in old:
        with contextlib.suppress(Exception):
            await store.delete(k)
    return "done"


def reel_brief(p: VideoProject) -> dict[str, Any]:
    meta = p.output_meta or {}
    return {
        "project_id": str(p.id),
        "version": meta.get("version", 1),
        "duration": meta.get("duration"),
        "cover_time": meta.get("cover_time"),
    }


async def attach_to_content(s: Any, p: VideoProject, user_id: uuid.UUID | None) -> None:
    """The first time: a new draft reel in the normal content flow (review, schedule,
    publish). Later: the new video replaces the old one; an approved or scheduled reel
    goes back to review, like any edited post."""
    if p.content_id:
        item = await s.get(ContentAsset, p.content_id)
        if item is not None and item.deleted_at is None:
            item.brief = {**(item.brief or {}), "reel": reel_brief(p)}
            if item.status in ("approved", "scheduled"):
                set_status(s, item, "in_review", actor_id=user_id, note="reel video changed")
            item.updated_at = datetime.now(UTC)
            return
    ai = dict(p.ai or {})
    caption = Caption.model_validate(ai.get("caption") or {})
    payload, report, g = await _checked_text(s, p, caption)
    title = (p.title or caption.hook or "Reel").strip().splitlines()[0][:120] or "Reel"
    item = ContentAsset(
        workspace_id=p.workspace_id,
        brand_id=p.brand_id,
        title=title,
        format="reel",
        platform="instagram",
        status="draft",
        brief={"brief": "Made in the Reel editor", "reel": reel_brief(p)},
        current=payload.model_dump(mode="json"),
        validation=report.model_dump(mode="json"),
        sources=ai.get("sources") or [],
        created_by=user_id or p.created_by,
    )
    s.add(item)
    await s.flush()
    s.add(
        ContentVersion(
            workspace_id=p.workspace_id,
            content_id=item.id,
            version=1,
            payload=item.current,
            validation=item.validation,
            sources=item.sources,
            edited_by_user=False,
            author=AUTHOR,
            model=ai.get("model"),
            prompt_version=reels_ai.PROMPT_VERSION,
            guideline_version=g.version,
        )
    )
    s.add(
        ContentStatusHistory(
            workspace_id=p.workspace_id,
            content_id=item.id,
            from_status=None,
            to_status="draft",
            actor_id=user_id,
            source="user",
            note="made in the Reel editor",
        )
    )
    p.content_id = item.id


async def _checked_text(s: Any, p: VideoProject, caption: Caption) -> tuple[Any, Any, Any]:
    """The AI's post text, checked against the brand's rules like any draft."""
    payload = caption_payload(caption)
    g = await latest_guidelines(s, p.workspace_id, p.brand_id)
    report = validate_draft(
        payload,
        fmt="reel",
        platform="instagram",
        rules=BrandRules(g.words_to_avoid, g.claims_to_avoid, g.hashtag_policy),
        originals=await insight_service.originals(s, p.workspace_id, p.brand_id),
    )
    return payload, report, g


def _blank(current: dict[str, Any] | None) -> bool:
    c = current or {}
    return not any(str(c.get(k) or "").strip() for k in ("hook", "body", "cta")) and not c.get(
        "hashtags"
    )


async def fill_empty_post(s: Any, p: VideoProject) -> bool:
    """The reel was made before the AI finished, so its draft post has no text: give it
    the AI's text now. Only a draft with nothing written; never overwrites someone's words."""
    if not p.content_id:
        return False
    item = await s.get(ContentAsset, p.content_id, with_for_update=True)
    if item is None or item.deleted_at is not None or item.status != "draft":
        return False
    if not _blank(item.current):
        return False
    ai = dict(p.ai or {})
    caption = Caption.model_validate(ai.get("caption") or {})
    payload, report, g = await _checked_text(s, p, caption)
    if _blank(payload.model_dump(mode="json")):
        return False
    last = await s.scalar(
        select(ContentVersion.version)
        .where(ContentVersion.content_id == item.id)
        .order_by(ContentVersion.version.desc())
        .limit(1)
    )
    item.current = payload.model_dump(mode="json")
    item.validation = report.model_dump(mode="json")
    item.sources = ai.get("sources") or []
    item.updated_at = datetime.now(UTC)
    if caption.hook and item.title in ("", "Reel"):
        item.title = caption.hook.strip().splitlines()[0][:120]
    s.add(
        ContentVersion(
            workspace_id=p.workspace_id,
            content_id=item.id,
            version=(last or 0) + 1,
            payload=item.current,
            validation=item.validation,
            sources=item.sources,
            edited_by_user=False,
            author=AUTHOR,
            model=ai.get("model"),
            prompt_version=reels_ai.PROMPT_VERSION,
            guideline_version=g.version,
        )
    )
    return True


# ---------------- after a restart, and clearing old uploads ----------------
async def recover() -> list[uuid.UUID]:
    """Worker start: renders cut off by a restart are marked failed (press Create reel
    again); projects still preparing are returned to be prepared again."""
    async with get_sessionmaker()() as s:
        for p in (
            await s.scalars(
                select(VideoProject).where(VideoProject.render_status.in_(["queued", "rendering"]))
            )
        ).all():
            p.render_status, p.render_error, p.render_progress = "failed", RESTARTED, 0
        for p in (
            await s.scalars(select(VideoProject).where(VideoProject.ai_status == "running"))
        ).all():
            p.ai_status, p.ai_error = "failed", "The AI was interrupted. Try again."
        for p in (
            await s.scalars(select(VideoProject).where(VideoProject.subs_status == "running"))
        ).all():
            p.subs_status, p.subs_error = "failed", "Making subtitles was interrupted. Try again."
        preparing = (
            await s.scalars(select(VideoProject.id).where(VideoProject.status == "preparing"))
        ).all()
        await s.commit()
    return list(preparing)


async def adding() -> list[uuid.UUID]:
    """Worker start: open reels with clips still waiting for their preview (added while
    editing, cut off by a restart), to be added again."""
    async with get_sessionmaker()() as s:
        rows = (
            await s.execute(
                select(VideoProject.id, VideoProject.clips).where(
                    VideoProject.status == "ready", VideoProject.deleted_at.is_(None)
                )
            )
        ).all()
    return [pid for pid, clips in rows if any(not c.get("preview_key") for c in clips or [])]


async def purge_raw(now: datetime | None = None) -> int:
    """Delete the raw uploads, preview copies and thumbnails of reels published more than
    a week ago. The finished MP4 and its cover stay."""
    now = now or datetime.now(UTC)
    cutoff = now - timedelta(days=get_settings().reel_keep_raw_days)
    store = get_store()
    cleared = 0
    async with get_sessionmaker()() as s:
        rows = (
            await s.scalars(
                select(VideoProject)
                .join(ContentAsset, ContentAsset.id == VideoProject.content_id)
                .where(
                    VideoProject.raw_deleted_at.is_(None),
                    ContentAsset.status == "published",
                    ContentAsset.published_at < cutoff,
                )
            )
        ).all()
        for p in rows:
            if song_key := (p.music or {}).get("key"):
                with contextlib.suppress(Exception):
                    await store.delete(song_key)
            for v in p.voices or []:
                with contextlib.suppress(Exception):
                    await store.delete(v["key"])
            for c in p.clips or []:
                keys = [c.get("key"), c.get("preview_key")]
                keys += [
                    f"reels/{p.workspace_id}/{p.id}/thumb-{c['id']}-{i}.jpg"
                    for i in range(int(c.get("thumbs") or 0))
                ]
                for k in keys:
                    if k:
                        with contextlib.suppress(Exception):
                            await store.delete(k)
            plan = p.plan or {}  # an AI reel's pictures and uploaded product photos
            extra = [(sc.get("ai_picture") or {}).get("key") for sc in plan.get("scenes") or []]
            for ph in plan.get("photos") or []:
                extra += [ph.get("key"), ph.get("thumb")]
            for k in extra:
                if k:
                    with contextlib.suppress(Exception):
                        await store.delete(k)
            p.raw_deleted_at = now
            cleared += 1
        await s.commit()
    return cleared
