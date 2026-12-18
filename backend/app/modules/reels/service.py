"""Reel editor business rules: projects, uploads (with their limits), saving the edit
list, the monthly reel limit and asking the worker for previews, AI and the render."""

import contextlib
import os
import tempfile
import uuid
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import UploadFile
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.storage import get_store
from app.modules.brands.models import Brand
from app.modules.content.models import ContentAsset
from app.modules.reels.models import VideoProject
from app.modules.reels.schemas import ReelPatch
from app.modules.workspaces.models import Workspace
from app.video import render as ff
from app.video.edit import Cutaway, EditList, Segment
from app.video.probe import VideoError, probe, probe_audio

NOT_FOUND = AppError(404, "not_found", "Reel not found")
VIDEO_TYPES = {".mp4": "video/mp4", ".mov": "video/quicktime", ".m4v": "video/mp4"}
MUSIC_TYPES = {
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
}
MUSIC_MAX_BYTES = 25 * 1024 * 1024
MUSIC_MAX_SECONDS = 15 * 60
VOICE_TYPES = {*MUSIC_TYPES, ".webm", ".weba", ".opus", ".mp4"}
VOICE_MAX_BYTES = 20 * 1024 * 1024
VOICE_MAX_SECONDS = 3 * 60
MAX_VOICES = 10
MIN_REEL_SECONDS = 3.0
CHUNK = 1024 * 1024


def _mb(n: int) -> str:
    return f"{n // (1024 * 1024)} MB"


def _minutes(seconds: float) -> str:
    m, s = divmod(round(seconds), 60)
    return f"{m} min {s} s" if m else f"{s} s"


def reel_limit(ws: Workspace | None) -> int:
    value = (ws.settings_json or {}).get("monthly_reel_limit") if ws else None
    return int(value) if value is not None else get_settings().default_monthly_reel_limit


async def reels_this_month(session: AsyncSession, workspace_id: uuid.UUID, tz_name: str) -> int:
    """Reels made this month (a reel counts once, when it's first made)."""
    local = datetime.now(UTC).astimezone(ZoneInfo(tz_name))
    start = datetime(local.year, local.month, 1, tzinfo=local.tzinfo).astimezone(UTC)
    n = await session.scalar(
        select(func.count())
        .select_from(VideoProject)
        .where(
            VideoProject.workspace_id == workspace_id,
            VideoProject.first_rendered_at.is_not(None),
            VideoProject.first_rendered_at >= start,
        )
    )
    return int(n or 0)


async def get_project(
    session: AsyncSession, workspace_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    p = await session.scalar(
        select(VideoProject).where(
            VideoProject.id == project_id,
            VideoProject.workspace_id == workspace_id,
            VideoProject.deleted_at.is_(None),
        )
    )
    if not p:
        raise NOT_FOUND
    return p


async def list_projects(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID | None,
    limit: int = 20,
    kind: str = "upload",
) -> list[VideoProject]:
    stmt = select(VideoProject).where(
        VideoProject.workspace_id == workspace_id,
        VideoProject.deleted_at.is_(None),
        VideoProject.kind == kind,
    )
    if brand_id:
        stmt = stmt.where(VideoProject.brand_id == brand_id)
    stmt = stmt.order_by(VideoProject.updated_at.desc()).limit(limit)
    return list((await session.scalars(stmt)).all())


async def create_project(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    brand_id: uuid.UUID,
    title: str,
    use_documents: bool = True,
) -> VideoProject:
    brand = await session.scalar(
        select(Brand).where(Brand.id == brand_id, Brand.workspace_id == workspace_id)
    )
    if not brand:
        raise AppError(404, "not_found", "Brand not found")
    p = VideoProject(
        workspace_id=workspace_id,
        brand_id=brand_id,
        created_by=user_id,
        title=title.strip()[:200],
        use_documents=use_documents,
        clips=[],
        edit=EditList().model_dump(mode="json"),
        ai={},
        output_meta={},
    )
    session.add(p)
    await session.flush()
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="create",
        entity="reel",
        entity_id=p.id,
        diff={"brand_id": str(brand_id)},
    )
    await session.commit()
    await session.refresh(p)
    return p


async def add_clip(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    project_id: uuid.UUID,
    file: UploadFile,
) -> VideoProject:
    """Save one uploaded clip: checked for type, size (all clips together) and length,
    streamed to storage in pieces (never held whole in memory). Also while editing (a
    clip forgotten at the start): then /start makes its preview and puts it at the end
    of the timeline."""
    s = get_settings()
    p = await get_project(session, workspace_id, project_id)
    if p.status == "ready":
        if p.raw_deleted_at is not None:
            raise AppError(
                409, "raw_deleted", "This reel's original clips were cleared after posting"
            )
        if p.render_status in ("queued", "rendering"):
            raise AppError(409, "rendering", "Wait until the reel is made, then add clips")
    elif p.status != "uploading":
        raise AppError(409, "not_uploading", "Wait until the videos are ready, then add clips")
    if len(p.clips) >= s.reel_max_clips:
        raise AppError(422, "too_many_clips", f"A reel can use up to {s.reel_max_clips} clips")
    name = os.path.basename(file.filename or "clip.mp4")[:120]
    ext = os.path.splitext(name)[1].lower()
    if ext not in VIDEO_TYPES:
        raise AppError(415, "unsupported_file", "Upload MP4 or MOV videos")
    used = sum(int(c.get("size") or 0) for c in p.clips)
    room = s.reel_max_upload_bytes - used
    fd, path = tempfile.mkstemp(suffix=ext)
    try:
        size = 0
        with os.fdopen(fd, "wb") as out:
            while block := await file.read(CHUNK):
                size += len(block)
                if size > room:
                    raise AppError(
                        413,
                        "file_too_large",
                        f"All clips together must be {_mb(s.reel_max_upload_bytes)} or less",
                    )
                out.write(block)
        if size == 0:
            raise AppError(422, "empty_file", "This file is empty")
        try:
            info = await probe(path)
        except VideoError as exc:
            raise AppError(422, "bad_video", str(exc)) from exc
        total = sum(float(c.get("duration") or 0) for c in p.clips) + info.duration
        if total > s.reel_max_seconds + 0.5:
            raise AppError(
                422,
                "too_long",
                f"All clips together can be up to {_minutes(s.reel_max_seconds)} of video. "
                f"These would be {_minutes(total)}: trim the clip on your phone or pick a "
                "shorter one.",
            )
        clip_id = uuid.uuid4().hex[:12]
        key = f"reels/{workspace_id}/{p.id}/raw-{clip_id}{ext}"
        await get_store().put_file(key, path, VIDEO_TYPES[ext])
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.remove(path)
    p.clips = [
        *p.clips,
        {"id": clip_id, "name": name, "key": key, "size": size, **info.as_dict(), "thumbs": 0},
    ]
    p.updated_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(p)
    return p


def _can_change(p: VideoProject) -> None:
    if p.raw_deleted_at is not None:
        raise AppError(409, "raw_deleted", "This reel's original clips were cleared after posting")
    if p.render_status in ("queued", "rendering"):
        raise AppError(409, "rendering", "Wait until the reel is made, then change the music")


async def set_music(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    project_id: uuid.UUID,
    file: UploadFile,
) -> VideoProject:
    """Save the reel's background song (replacing the one before): checked for type, size
    and length, streamed to storage in pieces. How it plays is saved with the edit."""
    p = await get_project(session, workspace_id, project_id)
    _can_change(p)
    name = os.path.basename(file.filename or "song.mp3")[:120]
    ext = os.path.splitext(name)[1].lower()
    if ext not in MUSIC_TYPES:
        raise AppError(415, "unsupported_file", "Upload an MP3, M4A, AAC, WAV or OGG song")
    fd, path = tempfile.mkstemp(suffix=ext)
    try:
        size = 0
        with os.fdopen(fd, "wb") as out:
            while block := await file.read(CHUNK):
                size += len(block)
                if size > MUSIC_MAX_BYTES:
                    raise AppError(
                        413, "file_too_large", f"A song must be {_mb(MUSIC_MAX_BYTES)} or less"
                    )
                out.write(block)
        if size == 0:
            raise AppError(422, "empty_file", "This file is empty")
        try:
            duration = await probe_audio(path)
        except VideoError as exc:
            raise AppError(422, "bad_audio", str(exc)) from exc
        if duration > MUSIC_MAX_SECONDS + 0.5:
            raise AppError(
                422, "too_long", f"A song can be up to {_minutes(MUSIC_MAX_SECONDS)} long"
            )
        music_id = uuid.uuid4().hex[:12]
        key = f"reels/{workspace_id}/{p.id}/music-{music_id}{ext}"
        await get_store().put_file(key, path, MUSIC_TYPES[ext])
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.remove(path)
    old = (p.music or {}).get("key")
    p.music = {
        "id": music_id,
        "name": name,
        "key": key,
        "mime": MUSIC_TYPES[ext],
        "size": size,
        "duration": duration,
    }
    p.updated_at = datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="update",
        entity="reel",
        entity_id=p.id,
        diff={"music": name},
    )
    await session.commit()
    if old:
        with contextlib.suppress(Exception):
            await get_store().delete(old)
    await session.refresh(p)
    return p


async def remove_music(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    """Take the background song away (its settings in the edit stay, turned off)."""
    p = await get_project(session, workspace_id, project_id)
    _can_change(p)
    old = (p.music or {}).get("key")
    p.music = None
    edit = EditList.model_validate(p.edit or {})
    p.edit = edit.model_copy(
        update={"music": edit.music.model_copy(update={"on": False})}
    ).model_dump(mode="json")
    p.updated_at = datetime.now(UTC)
    await session.commit()
    if old:
        with contextlib.suppress(Exception):
            await get_store().delete(old)
    await session.refresh(p)
    return p


async def add_voice(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    project_id: uuid.UUID,
    file: UploadFile,
) -> VideoProject:
    """Save a recorded voiceover (or a voice file), turned into M4A. Where it plays is
    saved with the edit (edit.voiceovers); the new one is the last in `voices`."""
    p = await get_project(session, workspace_id, project_id)
    _can_change(p)
    if len(p.voices or []) >= MAX_VOICES:
        raise AppError(422, "too_many_voices", f"A reel can have up to {MAX_VOICES} voiceovers")
    name = os.path.basename(file.filename or "voiceover.webm")[:120]
    ext = os.path.splitext(name)[1].lower()
    if ext not in VOICE_TYPES:
        raise AppError(415, "unsupported_file", "Record a voiceover, or upload an MP3 or M4A")
    fd, path = tempfile.mkstemp(suffix=ext)
    out = path + ".m4a"
    try:
        size = 0
        with os.fdopen(fd, "wb") as f:
            while block := await file.read(CHUNK):
                size += len(block)
                if size > VOICE_MAX_BYTES:
                    raise AppError(
                        413, "file_too_large", f"A voiceover must be {_mb(VOICE_MAX_BYTES)} or less"
                    )
                f.write(block)
        if size == 0:
            raise AppError(422, "empty_file", "The recording is empty. Try again.")
        try:
            await ff.run(ff.voice_command(path, out))
            duration = await probe_audio(out, min_seconds=0.3)
        except VideoError as exc:
            raise AppError(
                422, "bad_audio", "The recording couldn't be read. Try recording again."
            ) from exc
        if duration > VOICE_MAX_SECONDS + 0.5:
            raise AppError(
                422, "too_long", f"A voiceover can be up to {_minutes(VOICE_MAX_SECONDS)} long"
            )
        voice_id = uuid.uuid4().hex[:12]
        key = f"reels/{workspace_id}/{p.id}/voice-{voice_id}.m4a"
        await get_store().put_file(key, out, "audio/mp4")
    finally:
        for f_ in (path, out):
            with contextlib.suppress(FileNotFoundError):
                os.remove(f_)
    p.voices = [
        *(p.voices or []),
        {
            "id": voice_id,
            "name": name,
            "key": key,
            "mime": "audio/mp4",
            "size": size,
            "duration": duration,
        },
    ]
    p.updated_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(p)
    return p


async def remove_voice(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    project_id: uuid.UUID,
    voice_id: str,
) -> VideoProject:
    """Delete a voiceover, and take it off the edit."""
    p = await get_project(session, workspace_id, project_id)
    _can_change(p)
    voice = next((v for v in p.voices or [] if v["id"] == voice_id), None)
    if voice is None:
        raise AppError(404, "not_found", "Voiceover not found")
    p.voices = [v for v in p.voices if v["id"] != voice_id]
    edit = EditList.model_validate(p.edit or {})
    p.edit = edit.model_copy(
        update={"voiceovers": [vo for vo in edit.voiceovers if vo.id != voice_id]}
    ).model_dump(mode="json")
    p.updated_at = datetime.now(UTC)
    await session.commit()
    with contextlib.suppress(Exception):
        await get_store().delete(voice["key"])
    await session.refresh(p)
    return p


async def remove_clip(
    session: AsyncSession, workspace_id: uuid.UUID, project_id: uuid.UUID, clip_id: str
) -> VideoProject:
    p = await get_project(session, workspace_id, project_id)
    if p.status != "uploading":
        raise AppError(409, "not_uploading", "Clips can only be removed before editing starts")
    clip = next((c for c in p.clips if c["id"] == clip_id), None)
    if clip is None:
        raise AppError(404, "not_found", "Clip not found")
    p.clips = [c for c in p.clips if c["id"] != clip_id]
    await session.commit()
    try:
        await get_store().delete(clip["key"])
    except Exception:  # noqa: S110 - a missing file must not block removing the clip
        pass
    await session.refresh(p)
    return p


async def _enqueue(function: str, *args: Any) -> None:
    from app.modules.jobs import service as jobs

    try:
        pool = await jobs.get_pool()  # module lookup: tests swap in a fake queue
        await pool.enqueue_job(function, *args)
    except Exception as exc:
        raise AppError(503, "queue_unavailable", "Background queue is unavailable") from exc


async def start_editing(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    """Uploads are done: make the preview copies and thumbnails, then the AI looks. While
    editing: make the new clips' previews and put them at the end of the timeline (the
    reel stays open meanwhile; each clip shows `ready` once it can be used)."""
    p = await get_project(session, workspace_id, project_id)
    if p.status == "ready":
        if any(not c.get("preview_key") for c in p.clips):
            p.error = None
            await session.commit()
            await _enqueue("reel_add_clips_job", str(p.id))
            await session.refresh(p)
        return p
    if p.status not in ("uploading", "failed"):
        return p
    if not p.clips:
        raise AppError(422, "no_clips", "Upload at least one video first")
    p.status, p.error, p.ai_status, p.ai_error = "preparing", None, "waiting", None
    await session.commit()
    await _enqueue("reel_prepare_job", str(p.id))
    await session.refresh(p)
    return p


async def retry_ai(
    session: AsyncSession, workspace_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    p = await get_project(session, workspace_id, project_id)
    if p.status != "ready":
        raise AppError(409, "not_ready", "The videos are still being prepared")
    if p.ai_status in ("waiting", "running"):
        return p
    p.ai_status, p.ai_error = "waiting", None
    await session.commit()
    await _enqueue("reel_ai_job", str(p.id))
    await session.refresh(p)
    return p


async def request_subtitles(
    session: AsyncSession, workspace_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    """Have the AI write subtitles for what is said (replacing any made before)."""
    p = await get_project(session, workspace_id, project_id)
    if p.status != "ready":
        raise AppError(409, "not_ready", "The videos are still being prepared")
    if p.raw_deleted_at is not None:
        raise AppError(409, "raw_deleted", "This reel's original clips were cleared after posting")
    if p.subs_status == "running":
        return p
    p.subs_status, p.subs_error = "running", None
    await session.commit()
    await _enqueue("reel_subtitles_job", str(p.id))
    await session.refresh(p)
    return p


def check_edit(
    edit: EditList, clips: list[dict[str, Any]], voices: list[dict[str, Any]] | None = None
) -> EditList:
    """Every piece points at an uploaded clip and stays inside it; every voiceover at a
    recorded voice (others are dropped)."""
    by_id = {c["id"]: c for c in clips}
    fixed: list[Segment] = []
    for seg in edit.segments:
        clip = by_id.get(seg.clip_id)
        if clip is None:
            raise AppError(422, "bad_edit", "A piece of the timeline points at a missing clip")
        dur = float(clip.get("duration") or 0)
        if seg.start >= dur:
            raise AppError(422, "bad_edit", "A trimmed piece starts after its clip ends")
        fixed.append(seg.model_copy(update={"end": min(seg.end, dur)}))
    # Cutaways: from an uploaded clip, and no longer than what is left of it.
    cutaways: list[Cutaway] = []
    for c in edit.cutaways:
        clip = by_id.get(c.clip_id)
        if clip is None:
            raise AppError(422, "bad_edit", "A cutaway points at a missing clip")
        left = float(clip.get("duration") or 0) - c.start
        if left < 0.3:
            raise AppError(422, "bad_edit", "A cutaway starts too close to the end of its clip")
        cutaways.append(c.model_copy(update={"length": round(min(c.length, left), 3)}))
    # Subtitle lines of a clip that is gone are dropped.
    subs = edit.subtitles
    lines = [line for line in subs.lines if line.clip_id in by_id]
    have = {v["id"] for v in voices or []}
    return edit.model_copy(
        update={
            "voiceovers": [vo for vo in edit.voiceovers if vo.id in have],
            "segments": fixed,
            "cutaways": cutaways,
            "subtitles": subs.model_copy(update={"lines": lines}),
        }
    )


async def save(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    project_id: uuid.UUID,
    data: ReelPatch,
) -> VideoProject:
    p = await get_project(session, workspace_id, project_id)
    if p.raw_deleted_at is not None:
        raise AppError(409, "raw_deleted", "This reel's original clips were cleared after posting")
    if data.title is not None:
        p.title = data.title.strip()[:200]
    if data.use_documents is not None:
        p.use_documents = data.use_documents
    if data.edit is not None:
        p.edit = check_edit(data.edit, p.clips, p.voices).model_dump(mode="json")
    if data.caption is not None:
        p.ai = {**(p.ai or {}), "caption": data.caption.model_dump(mode="json")}
    p.updated_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(p)
    return p


async def request_render(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    """Create reel: check it can be made (length, limit, the post's state), then queue it.
    Only one reel is rendered at a time; the others wait their turn."""
    s = get_settings()
    p = await get_project(session, workspace_id, project_id)
    if p.status != "ready":
        raise AppError(409, "not_ready", "The videos are still being prepared")
    if p.raw_deleted_at is not None:
        raise AppError(409, "raw_deleted", "This reel's original clips were cleared after posting")
    if p.render_status in ("queued", "rendering"):
        raise AppError(409, "rendering", "This reel is already being made")
    edit = EditList.model_validate(p.edit or {})
    if not edit.segments:
        raise AppError(422, "empty_reel", "Add at least one clip to the timeline")
    if edit.length < MIN_REEL_SECONDS:
        raise AppError(422, "too_short", "A reel must be at least 3 seconds long")
    if edit.length > s.reel_max_seconds + 0.5:
        raise AppError(
            422,
            "too_long",
            f"A reel can be up to {_minutes(s.reel_max_seconds)}. Trim it a little.",
        )
    if p.content_id:
        item = await session.get(ContentAsset, p.content_id)
        if item and item.status == "published":
            raise AppError(409, "published", "This reel is already posted, so it can't change")
    if p.first_rendered_at is None:
        ws = await session.get(Workspace, workspace_id)
        limit = reel_limit(ws)
        used = await reels_this_month(session, workspace_id, ws.timezone if ws else "UTC")
        if used >= limit:
            raise AppError(
                409,
                "reel_limit",
                f"Monthly reel limit reached ({limit}). The owner can raise it in "
                "Settings → Usage.",
            )
    p.render_status, p.render_progress, p.render_error = "queued", 0, None
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="render",
        entity="reel",
        entity_id=p.id,
        diff={"seconds": round(edit.length, 1), "pieces": len(edit.segments)},
    )
    await session.commit()
    try:
        await _enqueue("reel_render_job", str(p.id), str(user_id))
    except AppError:
        p.render_status = "idle"
        await session.commit()
        raise
    await session.refresh(p)
    return p


async def delete_project(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, project_id: uuid.UUID
) -> None:
    """Throw away an unfinished reel and its uploads. A made reel belongs to its post."""
    p = await get_project(session, workspace_id, project_id)
    if p.content_id:
        raise AppError(409, "has_post", "This reel is already a post. Delete the post instead.")
    if p.render_status in ("queued", "rendering") or p.status == "preparing":
        raise AppError(409, "busy", "Wait until this reel has finished processing")
    p.deleted_at = datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="delete",
        entity="reel",
        entity_id=p.id,
        diff={},
    )
    await session.commit()
    store = get_store()
    if song_key := (p.music or {}).get("key"):
        with contextlib.suppress(Exception):
            await store.delete(song_key)
    for v in p.voices or []:
        with contextlib.suppress(Exception):
            await store.delete(v["key"])
    for sc in (p.plan or {}).get("scenes") or []:  # an AI reel's pictures
        if pic_key := (sc.get("ai_picture") or {}).get("key"):
            with contextlib.suppress(Exception):
                await store.delete(pic_key)
    for ph in (p.plan or {}).get("photos") or []:  # and its uploaded product photos
        for key in (ph.get("key"), ph.get("thumb")):
            if key:
                with contextlib.suppress(Exception):
                    await store.delete(key)
    for c in p.clips or []:
        keys = [c.get("key"), c.get("preview_key")]
        keys += [
            f"reels/{workspace_id}/{p.id}/thumb-{c['id']}-{i}.jpg"
            for i in range(int(c.get("thumbs") or 0))
        ]
        for k in keys:
            if k:
                try:
                    await store.delete(k)
                except Exception:  # noqa: S112 - a missing file must not stop the rest
                    continue


async def set_reel_limit(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, limit: int
) -> None:
    ws = await session.get(Workspace, workspace_id)
    assert ws is not None
    ws.settings_json = {**(ws.settings_json or {}), "monthly_reel_limit": limit}
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="update",
        entity="workspace",
        entity_id=workspace_id,
        diff={"monthly_reel_limit": limit},
    )
    await session.commit()
