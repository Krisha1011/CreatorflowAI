"""ffmpeg commands for the Reel editor: preview copies, thumbnails and the final render.

The final render runs in two steps so only one video is being decoded at a time (the
laptop it runs on has little memory):
1. each timeline piece is cut, sped up, rotated upright, turned from HDR to normal
   colour, framed to 1080x1920 at a constant 30 fps (`segment_command`);
2. the pieces are joined, coloured, given the hook and timed text and the audio clean-up,
   and written as H.264 High + AAC with faststart (`final_command`).
With cutaways, step 1 makes the picture (edit.picture_plan: the main pieces with the
cutaways' windows cut in) and the sound (always the main pieces) as separate pieces, and
step 2 joins the two lists, so a voice carries on under a cutaway. A transition between
two pieces (a wipe or a zoom) is made in step 1, inside the piece it leads into (see
segment_command).
The command builders are pure functions, so tests check them without running ffmpeg.
"""

import asyncio
import logging
import textwrap
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from app.video.edit import (
    DUCK_LEVEL,
    MUSIC_FADE_IN,
    MUSIC_FADE_OUT,
    Crop,
    Cut,
    EditList,
    Segment,
    TextLook,
    Voiceover,
    combined,
    subtitle_windows,
)
from app.video.probe import ClipInfo, VideoError

log = logging.getLogger(__name__)

W, H, FPS = 1080, 1920, 30
PREVIEW_SHORT_SIDE = 540
MAX_THUMBS = 12
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_DIR = Path(__file__).parent / "fonts"
HOOK_FONT_SIZE = 72  # px on the 1080-wide frame, size "m"
HOOK_LINE_CHARS = 22
HOOK_SIZES = {"s": 0.8, "m": 1.0, "l": 1.25}
# font -> (file, characters per line at scale 1, scale so every font looks about as big).
# Google Fonts (OFL / Apache), licences in fonts/licenses; the frontend has the same files
# and numbers (hookStyles.ts) for the live preview.
HOOK_FONTS: dict[str, tuple[str, int, float]] = {
    "clean": (FONT, 20, 1.0),
    "marker": (str(FONT_DIR / "PermanentMarker-Regular.ttf"), 19, 1.0),
    "brush": (str(FONT_DIR / "CaveatBrush-Regular.ttf"), 26, 1.35),
    "scribble": (str(FONT_DIR / "GloriaHallelujah.ttf"), 19, 1.0),
    "doodle": (str(FONT_DIR / "RubikDoodleShadow-Regular.ttf"), 17, 1.05),
    "comic": (str(FONT_DIR / "Bangers-Regular.ttf"), 24, 1.3),
    "bold": (str(FONT_DIR / "Anton-Regular.ttf"), 24, 1.15),
    "tall": (str(FONT_DIR / "BebasNeue-Regular.ttf"), 30, 1.4),
    "script": (str(FONT_DIR / "Pacifico-Regular.ttf"), 18, 1.05),
}


def hook_scale(hook: TextLook) -> float:
    return HOOK_SIZES[hook.size] * HOOK_FONTS[hook.font][2]


# Turns HDR (HLG / PQ) phone video into normal (SDR, BT.709) colour.
TONEMAP = (
    "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
    "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"
)


def _num(x: float) -> str:
    """A short, stable number for filter arguments (0.5 -> '0.5', 1.0 -> '1')."""
    return f"{x:.4f}".rstrip("0").rstrip(".") or "0"


def _even(x: float) -> int:
    return round(x / 2) * 2


def frame_filter(crop: Crop, w: int = W, h: int = H) -> str:
    """Fit or fill the 9:16 frame, as the editor's Crop tab shows it."""
    if crop.mode == "fit":
        return (
            f"scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos,"
            f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black"
        )
    zw, zh = _even(w * crop.zoom), _even(h * crop.zoom)
    return (
        f"scale={zw}:{zh}:force_original_aspect_ratio=increase:flags=lanczos,"
        f"crop={w}:{h}:(iw-{w})*{_num(crop.x)}:(ih-{h})*{_num(crop.y)}"
    )


def is_small(info: ClipInfo) -> bool:
    return min(info.width, info.height) < 1080


@dataclass(frozen=True)
class Piece:
    """One timeline segment (or one piece of the picture plan) with its source file. A
    piece that comes in with a transition has `tail`: the piece before's clip, on from its cut."""

    segment: Segment | Cut
    path: str
    info: ClipInfo
    tail: "Piece | None" = None


Streams = Literal["both", "video", "audio"]


def video_chain(seg: Segment | Cut, info: ClipInfo, edit: EditList) -> list[str]:
    """Speed, SDR, framing and 30 fps for one source (the same for a transition's tail)."""
    video = [f"setpts=(PTS-STARTPTS)/{_num(seg.speed)}"]
    if info.hdr:
        video.append(TONEMAP)
    if edit.auto_enhance and is_small(info):
        video.append("hqdn3d=2:1.5:4:3")  # clean noise before it is enlarged
    video += [frame_filter(edit.crop), "setsar=1", f"fps={FPS}", "format=yuv420p"]
    return video


def transition_of(piece: Piece) -> tuple[str, float, Piece] | None:
    """(kind, seconds, tail piece) when this piece comes in with a transition."""
    seg = piece.segment
    if (
        not isinstance(seg, Cut)
        or seg.transition == "none"
        or not piece.tail
        or seg.transition_seconds <= 0
    ):
        return None
    return seg.transition, seg.transition_seconds, piece.tail


# Our transition names -> ffmpeg xfade's (the rest only lose their underscore).
XFADE = {"zoom_in": "zoomin", "dissolve": "fade", "fade_black": "fadeblack"}


def transition_graph(kind: str, d: float, tail: str, video: str) -> str:
    """The filter graph that joins the tail ([1:v] after `tail`) into this piece ([0:v]
    after `video`) over its first `d` seconds, as [v]; the length stays this piece's.
    Wipes, slides, zoom in, dissolve and fade to black are ffmpeg's xfade (wipeleft,
    slideleft..., zoomin, fade, fadeblack). Zoom out is zoomin
    played backwards: with the pieces' roles swapped and both reversed, the outgoing
    picture dissolves into this piece close up, which then settles back to normal."""
    n = _num(d)
    a = (
        f"[1:v]{tail},tpad=stop_mode=clone:stop_duration={n},trim=duration={n},"
        f"setpts=PTS-STARTPTS,fps={FPS}[a];"  # xfade wants a frame rate set on both
    )
    if kind != "zoom_out":
        xfade = XFADE.get(kind, kind.replace("_", ""))
        return f"{a}[0:v]{video}[b];[a][b]xfade=transition={xfade}:duration={n}:offset=0[v]"
    return (
        f"{a}[0:v]{video},split[b0][b1];"
        f"[b0]trim=duration={n},setpts=PTS-STARTPTS,reverse,fps={FPS}[bh];"
        f"[b1]trim=start={n},setpts=PTS-STARTPTS[br];"
        f"[a]reverse,fps={FPS}[ar];"  # reverse drops the frame rate xfade needs
        f"[bh][ar]xfade=transition=zoomin:duration={n}:offset=0,reverse,"
        f"setpts=PTS-STARTPTS,fps={FPS}[bt];"
        f"[bt][br]concat=n=2:v=1:a=0,fps={FPS}[v]"
    )


def segment_command(
    piece: Piece, edit: EditList, out: str, threads: int = 2, streams: Streams = "both"
) -> list[str]:
    """Step 1 for one piece: cut, speed, upright, SDR, 1080x1920 at 30 fps. With cutaways
    the picture and the sound are made apart ("video" / "audio"): the picture follows the
    picture plan, the sound always follows the main pieces. A piece that comes in with a
    transition (a wipe or a zoom) also reads the piece before's clip on from its cut (frozen
    on its last frame if the clip ends) and gives way to it over its first moments; the
    length stays the same."""
    seg, info = piece.segment, piece.info
    length = seg.end - seg.start
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error"]
    audio = []
    if seg.speed != 1:
        audio.append(f"atempo={_num(seg.speed)}")
    audio += ["aresample=48000", "aformat=sample_fmts=s16:channel_layouts=stereo"]
    if streams == "audio" and not info.has_audio:
        # Only silence is needed: no reason to open the clip at all.
        cmd += ["-f", "lavfi", "-t", _num(seg.length), "-i", "anullsrc=r=48000:cl=stereo"]
        return [*cmd, "-af", ",".join(audio), "-c:a", "pcm_s16le", out]
    # -ss before -i seeks fast and stays frame-accurate when re-encoding. Phone rotation
    # is applied automatically (ffmpeg's autorotate is on by default).
    cmd += ["-ss", _num(seg.start), "-t", _num(length), "-i", piece.path]
    if streams == "audio":
        return [*cmd, "-map", "0:a:0", "-vn", "-af", ",".join(audio), "-c:a", "pcm_s16le", out]
    video = ",".join(video_chain(seg, info, edit))
    joined = transition_of(piece)
    if joined:
        kind, d, tail = joined
        t = tail.segment
        # Near the end of its clip there may be little left: start a little earlier so
        # there is a frame to hold, and tpad holds the last one for the rest of the join.
        t_start = max(0.0, min(t.start, tail.info.duration - 0.25))
        cmd += ["-ss", _num(t_start), "-t", _num(t.end - t.start), "-i", tail.path]
        graph = transition_graph(kind, d, ",".join(video_chain(t, tail.info, edit)), video)
        picture = ["-filter_complex", graph, "-map", "[v]"]
    else:
        picture = ["-map", "0:v:0", "-vf", video]
    x264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-threads", str(threads)]
    if streams == "video":
        return [*cmd, *picture, "-an", *x264, out]
    if not info.has_audio:
        # Silent clips get silence, so every piece has sound and they join cleanly.
        silence = 2 if joined else 1
        cmd += ["-f", "lavfi", "-t", _num(seg.length), "-i", "anullsrc=r=48000:cl=stereo"]
        cmd += [*picture, "-map", f"{silence}:a:0"]
    else:
        cmd += [*picture, "-map", "0:a:0"]
    cmd += ["-af", ",".join(audio)]
    cmd += x264
    cmd += ["-c:a", "pcm_s16le", "-shortest", out]
    return cmd


def color_filters(edit: EditList) -> list[str]:
    """Adjust sliders + the chosen look (+ Auto-enhance) as ffmpeg filters."""
    a = combined(edit)
    out: list[str] = []
    if edit.auto_enhance:
        out.append("normalize=smoothing=24:independence=0:strength=0.6")  # auto levels
    eq = []
    if a.brightness:
        eq.append(f"brightness={_num(a.brightness / 100 * 0.15)}")
    if a.contrast:
        eq.append(f"contrast={_num(1 + a.contrast / 100 * 0.5)}")
    if a.saturation:
        eq.append(f"saturation={_num(1 + a.saturation / 100)}")
    if eq:
        out.append("eq=" + ":".join(eq))
    if a.warmth:
        t = a.warmth / 100
        out.append(
            f"colorbalance=rs={_num(0.08 * t)}:rm={_num(0.1 * t)}:rh={_num(0.04 * t)}"
            f":bs={_num(-0.08 * t)}:bm={_num(-0.1 * t)}:bh={_num(-0.04 * t)}"
        )
    sharp = a.sharpness / 100 * 1.2 + (0.5 if edit.auto_enhance else 0)
    if sharp > 0:
        out.append(f"unsharp=5:5:{_num(sharp)}:5:5:0")
    return out


def line_chars(hook: TextLook) -> int:
    """Characters per line for this font and size (wide fonts get fewer)."""
    return max(8, round(HOOK_FONTS[hook.font][1] / hook_scale(hook)))


def wrap_hook(text: str, hook: TextLook | None = None) -> str:
    """Up to 3 lines; the same word wrap as hookStyles.ts wrapHook, so the preview breaks
    the lines where the finished reel does."""
    width = line_chars(hook) if hook else HOOK_LINE_CHARS
    return "\n".join(textwrap.wrap(text, width)[:3])


def _ff_color(hex_color: str, alpha: float = 1.0) -> str:
    return f"0x{hex_color.lstrip('#')}@{_num(alpha)}"


def contrast_color(hex_color: str) -> str:
    """Black or white, whichever reads better on this colour."""
    n = int(hex_color.lstrip("#"), 16)
    r, g, b = (n >> 16) & 255, (n >> 8) & 255, n & 255
    return "#111111" if 0.299 * r + 0.587 * g + 0.114 * b > 150 else "#ffffff"


def hook_motion(anim: str, seconds: float, t: str = "t") -> tuple[str, str]:
    """(alpha expression, y offset expression in px) for the entry animation; the same
    curves as hookStyles.ts motionAt. Everything fades out in the last 0.3 s. `t` is the
    time since the text appeared ("(t-4.5)" for text that comes in 4.5 s into the reel)."""
    out = f"({_num(seconds)}-{t})/0.3"
    if anim == "none":
        return f"max(0,min(1,{out}))", "0"
    fade_in = f"{t}/0.35" if anim == "fade" else f"{t}/0.2"
    alpha = f"max(0,min(min(1,{fade_in}),{out}))"
    if anim == "slide":
        return alpha, f"90*pow(max(0,1-{t}/0.45),2)"
    if anim == "bounce":
        return alpha, f"-110*exp(-5*{t})*cos(13*{t})"
    return alpha, "0"


def hook_filter(edit: EditList, text_file: str) -> str | None:
    """drawtext for the hook during the first seconds (text read from a file, so no
    character in it can break the command). Some styles draw two layers (a glow)."""
    hook = edit.hook
    if not hook.on or not hook.text.strip():
        return None
    return text_filter(hook, text_file, 0.0, hook.seconds)


def text_filter(
    look: TextLook, text_file: str, at: float, seconds: float, *, still: bool = False
) -> str:
    """drawtext for words shown from `at` for `seconds` (seconds into the reel). `still`:
    no entry or fade (subtitles, which change many times a second)."""
    font = HOOK_FONTS[look.font][0]
    size = round(HOOK_FONT_SIZE * hook_scale(look))
    k = HOOK_SIZES[look.size]  # boxes, outlines and shadows grow with the chosen size
    if still:
        alpha, dy = "1", "0"
        enable = f"between(t,{_num(at)},{_num(at + seconds)})"
    elif at > 0:
        alpha, dy = hook_motion(look.anim, seconds, f"(t-{_num(at)})")
        enable = f"between(t,{_num(at)},{_num(at + seconds)})"
    else:
        alpha, dy = hook_motion(look.anim, seconds)
        enable = f"lt(t,{_num(seconds)})"
    base = (
        # expansion=none: the words are drawn as typed ("50%", "%{n}" and "\\" too).
        f"drawtext=fontfile={font}:textfile={text_file}:expansion=none:fontsize={size}"
        f":line_spacing={round(14 * k)}:text_align=C"
        f":x=(w-text_w)/2:y='h*{_num(look.y)}-text_h/2+{dy}'"
        f":alpha='{alpha}':enable='{enable}'"
    )
    c, ink = look.color, contrast_color(look.color)
    pad = round(28 * k)
    if look.style == "box":
        return f"{base}:fontcolor={_ff_color(c)}:box=1:boxcolor=black@0.55:boxborderw={pad}"
    if look.style == "pop":
        return f"{base}:fontcolor={_ff_color(ink)}:box=1:boxcolor={_ff_color(c)}:boxborderw={pad}"
    if look.style == "outline":
        return (
            f"{base}:fontcolor={_ff_color(c)}:borderw={round(6 * k)}:bordercolor={_ff_color(ink)}"
        )
    if look.style == "shadow":
        off = round(7 * k)
        return f"{base}:fontcolor={_ff_color(c)}:shadowcolor=black@0.8:shadowx={off}:shadowy={off}"
    if look.style == "neon":
        glow = f"{base}:fontcolor={_ff_color(c, 0.35)}:borderw={round(16 * k)}:bordercolor={_ff_color(c, 0.3)}"
        top = f"{base}:fontcolor=0xffffff:borderw={round(3 * k)}:bordercolor={_ff_color(c)}"
        return f"{glow},{top}"
    # plain: just the words, with a soft drop shadow so they read on any picture
    return (
        f"{base}:fontcolor={_ff_color(c)}:shadowcolor=black@0.45:shadowx=0:shadowy={round(4 * k)}"
    )


def audio_filters(edit: EditList) -> list[str]:
    out = []
    if edit.audio.volume != 100:
        out.append(f"volume={_num(edit.audio.volume / 100)}")
    if edit.audio.clean_voice:
        # Remove steady background noise, then even out loudness (Instagram's level).
        out += ["highpass=f=80", "afftdn=nf=-25", "loudnorm=I=-16:TP=-1.5:LRA=11"]
    out.append("aresample=48000")
    return out


# A recorded voiceover to lay over the reel: (ffmpeg input, its place, its length in s).
VoiceInput = tuple[str, Voiceover, float]


def duck_filter(seconds: float, voices: Sequence[VoiceInput]) -> str | None:
    """Lower a sound to DUCK_LEVEL while any voiceover speaks (None: no voiceover)."""
    spans = [
        f"between(t,{_num(vo.at)},{_num(min(seconds, vo.at + length))})"
        for _inp, vo, length in voices
        if vo.at < seconds
    ]
    return f"volume={_num(DUCK_LEVEL)}:enable='{'+'.join(spans)}'" if spans else None


def mix_graph(
    edit: EditList,
    seconds: float,
    voice: str,
    song: str | None,
    voices: Sequence[VoiceInput] = (),
) -> str:
    """The filter graph that mixes the reel's own sound (input `voice`) with the song
    (input `song`, looped forever) and the voiceovers, as [a], `seconds` long.
    The reel's sound gets its own volume and clean-up first. The song plays from
    edit.music.start seconds into it (looping back to its beginning when it ends), at its
    volume, faded in and out. Each voiceover starts at its place, at its volume; while one
    speaks the rest drop to DUCK_LEVEL (edit.audio.duck)."""
    duck = duck_filter(seconds, voices) if edit.audio.duck else None
    fmt = "aformat=sample_fmts=fltp:channel_layouts=stereo"
    own = [*audio_filters(edit)[:-1], fmt, *([duck] if duck else [])]
    parts = [f"[{voice}]{','.join(own)}[v0]"]
    names = ["[v0]"]
    if song:
        parts.append(f"[{song}]{','.join(music_filters(edit, seconds, duck))}[m0]")
        names.append("[m0]")
    for i, (inp, vo, _length) in enumerate(voices):
        ms = round(vo.at * 1000)
        parts.append(
            f"[{inp}]aresample=48000,{fmt},volume={_num(vo.volume / 100)},adelay={ms}:all=1[o{i}]"
        )
        names.append(f"[o{i}]")
    return (
        ";".join(parts)
        + ";"
        + "".join(names)
        # normalize=0: each keeps its own volume (amix would otherwise lower them all).
        + f"amix=inputs={len(names)}:duration=first:dropout_transition=0:normalize=0,"
        "alimiter=limit=0.95,aresample=48000[a]"
    )


def music_filters(edit: EditList, seconds: float, duck: str | None = None) -> list[str]:
    """The song's chain: its start, length, volume, fades (and the duck under voices)."""
    m = edit.music
    music = [
        f"atrim=start={_num(m.start)}",
        "asetpts=PTS-STARTPTS",
        f"atrim=duration={_num(seconds)}",
        "aresample=48000",
        "aformat=sample_fmts=fltp:channel_layouts=stereo",
        f"volume={_num(m.volume / 100)}",
    ]
    if m.fade_in:
        music.append(f"afade=t=in:d={_num(min(MUSIC_FADE_IN, seconds / 3))}")
    if m.fade_out:
        d = min(MUSIC_FADE_OUT, seconds / 3)
        music.append(f"afade=t=out:st={_num(max(0.0, seconds - d))}:d={_num(d)}")
    if duck:
        music.append(duck)
    return music


def final_command(
    list_file: str,
    edit: EditList,
    out: str,
    hook_file: str | None,
    threads: int = 2,
    *,
    audio_list: str | None = None,
    text_files: Sequence[str | None] = (),
    subtitle_files: Sequence[str] = (),
    music_file: str | None = None,
    voice_files: Sequence[tuple[str, Voiceover, float]] = (),
    seconds: float = 0.0,
) -> list[str]:
    """Step 2: join the pieces, colour, subtitles, hook and timed text, audio, H.264 High +
    AAC + faststart. With `audio_list` the picture pieces (list_file) and the sound pieces
    are joined apart; `text_files` has one file per edit.texts item (None: nothing to
    draw); `subtitle_files` one per edit.subtitle_windows(edit) window, in that order.
    `music_file`: the song to lay under the reel (edit.music); `voice_files`: (file, its
    place, its length) for each voiceover; the reel is `seconds` long."""
    video = color_filters(edit)
    # Subtitles go under the hook and timed text, which sit on top where they meet.
    for (a, b, _text), sub_file in zip(subtitle_windows(edit), subtitle_files, strict=False):
        video.append(text_filter(edit.subtitles, sub_file, a, b - a, still=True))
    drawtext = hook_filter(edit, hook_file) if hook_file else None
    if drawtext:
        video.append(drawtext)
    for item, file in zip(edit.texts, text_files, strict=False):
        if file and item.text.strip():
            video.append(text_filter(item, file, item.at, item.length))
    video.append("format=yuv420p")
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error"]
    cmd += ["-f", "concat", "-safe", "0", "-i", list_file]
    voice = "0:a:0"
    if audio_list:
        cmd += ["-f", "concat", "-safe", "0", "-i", audio_list]
        voice = "1:a:0"
    n = 2 if audio_list else 1  # the next input's number
    song = None
    if music_file and seconds > 0:
        song = f"{n}:a:0"
        cmd += ["-stream_loop", "-1", "-i", music_file]
        n += 1
    voices: list[VoiceInput] = []
    if seconds > 0:
        for path, vo, length in voice_files:
            voices.append((f"{n}:a:0", vo, length))
            cmd += ["-i", path]
            n += 1
    if song or voices:
        cmd += ["-filter_complex", mix_graph(edit, seconds, voice, song, voices)]
        cmd += ["-map", "0:v:0", "-map", "[a]", "-vf", ",".join(video)]
    else:
        if audio_list:
            cmd += ["-map", "0:v:0", "-map", voice]
        cmd += ["-vf", ",".join(video), "-af", ",".join(audio_filters(edit))]
    cmd += ["-c:v", "libx264", "-profile:v", "high", "-level:v", "4.1", "-preset", "veryfast"]
    cmd += ["-crf", "20", "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", str(FPS * 2)]
    cmd += ["-threads", str(threads), "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2"]
    cmd += ["-movflags", "+faststart", out]
    return cmd


def concat_list(paths: list[str]) -> str:
    """The concat demuxer's file list (paths are our own temp files)."""
    return "".join(f"file '{p}'\n" for p in paths)


def preview_command(src: str, info: ClipInfo, out: str) -> list[str]:
    """A small H.264 copy the browser can play (phones often record HEVC or HDR)."""
    video = [TONEMAP] if info.hdr else []
    if info.width >= info.height:
        video.append(f"scale=-2:{min(PREVIEW_SHORT_SIDE, _even(info.height))}")
    else:
        video.append(f"scale={min(PREVIEW_SHORT_SIDE, _even(info.width))}:-2")
    video += [f"fps={FPS}", "format=yuv420p"]
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-i", src]
    cmd += ["-vf", ",".join(video), "-c:v", "libx264", "-preset", "veryfast", "-crf", "27"]
    cmd += ["-g", str(FPS), "-threads", "2"]
    if info.has_audio:
        cmd += ["-c:a", "aac", "-b:a", "96k", "-ac", "2"]
    else:
        cmd += ["-an"]
    cmd += ["-movflags", "+faststart", out]
    return cmd


def voice_command(src: str, out: str) -> list[str]:
    """A recorded voice (the browser's WebM/Opus, or any sound file) as M4A: every
    browser can play it, and its length can be read (recordings often don't say)."""
    return [
        "ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-i", src,
        "-vn", "-ac", "1", "-ar", "48000", "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", out,
    ]  # fmt: skip


def pcm_voice_command(src: str, out: str, rate: int = 24000) -> list[str]:
    """The AI voice's raw 16-bit mono PCM as M4A, like a recorded voiceover."""
    return [
        "ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
        "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", src,
        "-vn", "-ac", "1", "-ar", "48000", "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", out,
    ]  # fmt: skip


Motion = Literal["zoom_in", "zoom_out", "pan_left", "pan_right"]
MOTIONS: tuple[Motion, ...] = ("zoom_in", "pan_left", "zoom_out", "pan_right")
MOTION_ZOOM = 0.12  # how far a still picture zooms over its scene
FIT_WIDTH, FIT_HEIGHT = 0.9, 0.62  # a fitted product photo's largest share of the frame


def motion_filter(motion: Motion, frames: int, fit: bool = False) -> str:
    """A slow zoom or pan over a still picture (Ken Burns), on the 1080x1920 frame. The
    picture is first made twice the frame's size so the movement stays smooth. `fit`
    (product photos): the whole picture is shown, over a blurred copy filling the frame,
    instead of being cropped to fill it."""
    p = f"on/{max(frames - 1, 1)}"
    centre_x, centre_y = "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"
    z, x, y = {
        "zoom_in": (f"1+{MOTION_ZOOM}*{p}", centre_x, centre_y),
        "zoom_out": (f"{1 + MOTION_ZOOM}-{MOTION_ZOOM}*{p}", centre_x, centre_y),
        "pan_left": ("1.1", f"(iw-iw/zoom)*(1-{p})", centre_y),
        "pan_right": ("1.1", f"(iw-iw/zoom)*{p}", centre_y),
    }[motion]
    fill = f"scale={2 * W}:{2 * H}:force_original_aspect_ratio=increase:flags=lanczos,crop={2 * W}:{2 * H}"
    if fit:
        fill = (
            f"split[bg][fg];[bg]{fill},boxblur=40:2,eq=brightness=-0.06[back];"
            f"[fg]scale={round(2 * W * FIT_WIDTH)}:{round(2 * H * FIT_HEIGHT)}:"
            "force_original_aspect_ratio=decrease:flags=lanczos[front];"
            "[back][front]overlay=(W-w)/2:(H-h)/2"
        )
    return (
        f"{fill},"
        f"zoompan=z='{z}':x='{x}':y='{y}':d={frames}:s={W}x{H}:fps={FPS},"
        "setsar=1,format=yuv420p"
    )


def image_scene_command(
    src: str, seconds: float, out: str, motion: Motion, fit: bool = False
) -> list[str]:
    """One AI reel scene from a still picture: `seconds` long, moving slowly, no sound."""
    frames = max(1, round(seconds * FPS))
    return [
        "ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-i", src,
        "-vf", motion_filter(motion, frames, fit), "-frames:v", str(frames),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-threads", "2",
        "-an", "-movflags", "+faststart", out,
    ]  # fmt: skip


def video_scene_command(src: str, seconds: float, out: str) -> list[str]:
    """One AI reel scene from a stock video: filling the 9:16 frame, looped if the video
    is shorter than the scene, `seconds` long, no sound."""
    return [
        "ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
        "-stream_loop", "-1", "-i", src, "-t", _num(seconds),
        "-vf", f"{frame_filter(Crop())},setsar=1,fps={FPS},format=yuv420p",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-threads", "2",
        "-an", "-movflags", "+faststart", out,
    ]  # fmt: skip


def thumb_count(duration: float) -> int:
    return max(1, min(MAX_THUMBS, int(duration // 1.5) + 1))


def thumbs_command(preview: str, duration: float, pattern: str) -> list[str]:
    """Evenly spaced small pictures of a clip for the timeline (from the preview copy)."""
    n = thumb_count(duration)
    every = max(duration / n, 0.1)
    return [
        "ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-i", preview,
        "-vf", f"fps=1/{_num(every)},scale=-2:160", "-frames:v", str(n), "-q:v", "6", pattern,
    ]  # fmt: skip


def cover_command(video: str, at: float, out: str) -> list[str]:
    return [
        "ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
        "-ss", _num(max(0.0, at)), "-i", video, "-frames:v", "1", "-q:v", "3", out,
    ]  # fmt: skip


Progress = Callable[[float], Awaitable[None]]


async def run(cmd: list[str], *, seconds: float = 0, on_progress: Progress | None = None) -> None:
    """Run ffmpeg; report how far it got (0..1) when `seconds` (output length) is known."""
    if on_progress and seconds > 0:
        cmd = [*cmd[:-1], "-progress", "pipe:1", "-nostats", cmd[-1]]
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    assert proc.stdout is not None and proc.stderr is not None
    err_task = asyncio.create_task(proc.stderr.read())
    async for raw in proc.stdout:
        line = raw.decode(errors="ignore").strip()
        if on_progress and seconds > 0 and line.startswith("out_time_us="):
            try:
                done = int(line.split("=", 1)[1]) / 1_000_000
            except ValueError:
                continue
            await on_progress(max(0.0, min(1.0, done / seconds)))
    code = await proc.wait()
    err = (await err_task).decode(errors="ignore")
    if code != 0:
        log.warning("ffmpeg failed", extra={"code": code, "stderr": err[-1500:]})
        raise VideoError("The video couldn't be processed. Try again, or try another clip.")
