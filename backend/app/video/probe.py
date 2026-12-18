"""Read a video's length, frame rate, size, rotation and HDR with ffprobe."""

import asyncio
import json
from dataclasses import asdict, dataclass
from typing import Any


class VideoError(RuntimeError):
    """A video problem; `str()` is a plain message for the person."""


@dataclass(frozen=True)
class ClipInfo:
    duration: float  # seconds
    fps: float
    width: int  # as shown (after rotation)
    height: int
    rotation: int  # degrees the phone recorded it turned by: 0, 90, 180, 270
    hdr: bool
    has_audio: bool
    codec: str

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


HDR_TRANSFERS = {"smpte2084", "arib-std-b67"}  # HDR10 / Dolby Vision base, and HLG


def _fps(rate: str | None) -> float:
    try:
        num, den = (rate or "0/1").split("/")
        return round(int(num) / int(den), 3) if int(den) else 0.0
    except ValueError:
        return 0.0


def _rotation(stream: dict[str, Any]) -> int:
    rot: Any = (stream.get("tags") or {}).get("rotate")
    for side in stream.get("side_data_list") or []:
        if "rotation" in side:
            rot = side["rotation"]
    try:
        return round(float(rot or 0)) % 360
    except (TypeError, ValueError):
        return 0


def parse(data: dict[str, Any]) -> ClipInfo:
    """ffprobe's JSON -> ClipInfo. Raises VideoError when there's no usable video."""
    streams = data.get("streams") or []
    video = next(
        (
            s
            for s in streams
            if s.get("codec_type") == "video"
            and not (s.get("disposition") or {}).get("attached_pic")
        ),
        None,
    )
    if video is None:
        raise VideoError("This file has no video in it. Upload an MP4 or MOV video.")
    try:
        duration = float(video.get("duration") or (data.get("format") or {}).get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    if duration <= 0.2:
        raise VideoError("This video is too short or couldn't be read.")
    w, h = int(video.get("width") or 0), int(video.get("height") or 0)
    if not w or not h:
        raise VideoError("This video's size couldn't be read. Try exporting it again.")
    rotation = _rotation(video)
    if rotation in (90, 270):
        w, h = h, w
    return ClipInfo(
        duration=round(duration, 3),
        fps=_fps(video.get("avg_frame_rate")) or _fps(video.get("r_frame_rate")),
        width=w,
        height=h,
        rotation=rotation,
        hdr=str(video.get("color_transfer") or "") in HDR_TRANSFERS,
        has_audio=any(s.get("codec_type") == "audio" for s in streams),
        codec=str(video.get("codec_name") or ""),
    )


async def probe(path: str) -> ClipInfo:
    proc = await asyncio.create_subprocess_exec(
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_streams",
        "-show_format",
        path,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    out, _ = await proc.communicate()
    if proc.returncode != 0:
        raise VideoError("This file isn't a video we can read. Upload an MP4 or MOV video.")
    try:
        data = json.loads(out or b"{}")
    except json.JSONDecodeError as exc:
        raise VideoError("This video couldn't be read. Try exporting it again.") from exc
    return parse(data)


def parse_audio(data: dict[str, Any], min_seconds: float = 1.0) -> float:
    """ffprobe's JSON -> the song's length in seconds. Raises VideoError without sound."""
    streams = data.get("streams") or []
    if not any(s.get("codec_type") == "audio" for s in streams):
        raise VideoError("This file has no sound in it. Upload an MP3, M4A or WAV song.")
    sound = next(s for s in streams if s.get("codec_type") == "audio")
    try:
        duration = float(sound.get("duration") or (data.get("format") or {}).get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    if duration < min_seconds:
        raise VideoError("This sound is too short or couldn't be read.")
    return round(duration, 3)


async def probe_audio(path: str, min_seconds: float = 1.0) -> float:
    """A song's (or a recorded voice's) length in seconds (MP3, M4A, WAV...)."""
    proc = await asyncio.create_subprocess_exec(
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_streams",
        "-show_format",
        path,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    out, _ = await proc.communicate()
    if proc.returncode != 0:
        raise VideoError("This file isn't a song we can read. Upload an MP3, M4A or WAV.")
    try:
        data = json.loads(out or b"{}")
    except json.JSONDecodeError as exc:
        raise VideoError("This song couldn't be read. Try exporting it again.") from exc
    return parse_audio(data, min_seconds)
