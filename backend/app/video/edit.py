"""The edit list: everything the person changed in the Reel editor, as one JSON object.

The browser plays it live (CSS filters, an overlay, trimming during playback); the
worker turns the same object into one ffmpeg command (app.video.render). Colour values
are in slider units (-100..100) so both sides read them the same way; LOOKS is mirrored
in frontend/src/features/reels/looks.ts.
"""

import re
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SPEEDS = (0.5, 1.0, 1.5, 2.0)
LookName = Literal["natural", "warm", "cool", "vivid", "pastel", "bw", "film"]
# Hook text looks; the font files are in app/video/fonts (render.HOOK_FONTS).
HookFont = Literal[
    "clean", "marker", "brush", "scribble", "doodle", "comic", "bold", "tall", "script"
]
HookStyle = Literal["box", "pop", "outline", "shadow", "neon", "plain"]
HookAnim = Literal["none", "fade", "slide", "bounce"]
# How a piece comes in after the one before it. wipe_left: the edge moves to the left, so
# the new piece shows from the right (ffmpeg xfade's wipeleft; previewed the same way).
# zoom_in: the piece before zooms into its centre, then dissolves into the new one (xfade's
# zoomin); zoom_out: the same played backwards, the new piece settling from close up.
# dissolve: the piece before fades into the new one (xfade's fade); fade_black: it fades to
# black, then the new one fades in (fadeblack); slide_left: the new piece pushes the one
# before out to the left (slideleft), and so on.
Transition = Literal[
    "none",
    "wipe_left",
    "wipe_right",
    "wipe_up",
    "wipe_down",
    "zoom_in",
    "zoom_out",
    "dissolve",
    "fade_black",
    "slide_left",
    "slide_right",
    "slide_up",
    "slide_down",
]
TRANSITION_SECONDS = 0.5
SLIDER = Field(default=0, ge=-100, le=100)


class Segment(BaseModel):
    """One piece of the timeline: part of an uploaded clip, in the order shown."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=40)
    clip_id: str = Field(min_length=1, max_length=40)
    start: float = Field(ge=0)  # seconds into the clip
    end: float = Field(gt=0)
    speed: float = 1.0  # one of SPEEDS
    # How this piece comes in after the one before (ignored on the first piece). The reel
    # keeps its length: the piece before plays on past its cut while the new one comes in.
    transition: Transition = "none"

    @field_validator("speed")
    @classmethod
    def _speed(cls, v: float) -> float:
        if v not in SPEEDS:
            raise ValueError("Speed must be 0.5x, 1x, 1.5x or 2x")
        return v

    @model_validator(mode="after")
    def _order(self) -> "Segment":
        if self.end - self.start < 0.2:
            raise ValueError("A clip must be at least 0.2 seconds long")
        return self

    @property
    def length(self) -> float:
        """How long it plays in the reel (after speed)."""
        return (self.end - self.start) / self.speed


class Adjust(BaseModel):
    model_config = ConfigDict(extra="ignore")

    brightness: float = SLIDER
    contrast: float = SLIDER
    saturation: float = SLIDER
    warmth: float = SLIDER
    sharpness: float = Field(default=0, ge=0, le=100)


class Look(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: LookName = "natural"
    strength: float = Field(default=100, ge=0, le=100)


class Crop(BaseModel):
    """fill: the picture covers the 9:16 frame and (x, y) says which part shows (0..1);
    fit: the whole picture shows, with black bars."""

    model_config = ConfigDict(extra="ignore")

    mode: Literal["fill", "fit"] = "fill"
    x: float = Field(default=0.5, ge=0, le=1)
    y: float = Field(default=0.5, ge=0, le=1)
    zoom: float = Field(default=1.0, ge=1, le=2)


class TextLook(BaseModel):
    """How words over the video look (the hook and the timed text); y is the text's centre
    (0 top, 1 bottom). Mirrored in frontend/src/features/reels/hookStyles.ts."""

    model_config = ConfigDict(extra="ignore")

    text: str = Field(default="", max_length=90)
    y: float = Field(default=0.2, ge=0.05, le=0.95)
    font: HookFont = "clean"
    style: HookStyle = "box"
    color: str = "#ffffff"
    size: Literal["s", "m", "l"] = "m"
    anim: HookAnim = "fade"

    @field_validator("text")
    @classmethod
    def _one_line(cls, v: str) -> str:
        return " ".join(v.split())

    @field_validator("color")
    @classmethod
    def _hex(cls, v: str) -> str:
        v = v.strip().lower()
        if not re.fullmatch(r"#[0-9a-f]{6}", v):
            raise ValueError("Pick a colour like #ffd60a")
        return v


class Hook(TextLook):
    """The words shown at the start of the reel."""

    on: bool = True
    seconds: float = Field(default=3.0, ge=1, le=5)


class TextItem(TextLook):
    """Words shown from `at` (seconds into the reel) for `length` seconds: a shade name on
    a swatch, the punchline after a setup, a closing line."""

    id: str = Field(min_length=1, max_length=40)
    at: float = Field(ge=0)
    length: float = Field(default=2.0, ge=0.3, le=30)
    y: float = Field(default=0.75, ge=0.05, le=0.95)


class Cutaway(BaseModel):
    """Another clip shown over the main video from `at` (seconds into the reel) for `length`
    seconds, starting `start` seconds into that clip. Its own sound is left out: the main
    video's sound (a voice, say) carries on underneath, as in B-roll."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=40)
    clip_id: str = Field(min_length=1, max_length=40)
    start: float = Field(default=0, ge=0)
    at: float = Field(ge=0)
    length: float = Field(default=2.0, ge=0.3, le=30)


class SubLine(BaseModel):
    """One subtitle line: what is said from `start` to `end` seconds into a clip. Kept in
    clip time, so trimming, reordering or speeding up a piece keeps it in step."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=40)
    clip_id: str = Field(min_length=1, max_length=40)
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    text: str = Field(default="", max_length=90)

    @field_validator("text")
    @classmethod
    def _one_line(cls, v: str) -> str:
        return " ".join(v.split())


class Subtitles(TextLook):
    """The words people say, shown along the bottom while they say them. `shift` moves
    every line earlier (-) or later (+) in seconds, for when they feel a little off."""

    on: bool = False
    y: float = Field(default=0.78, ge=0.05, le=0.95)
    size: Literal["s", "m", "l"] = "s"
    anim: HookAnim = "none"
    shift: float = Field(default=0.0, ge=-2, le=2)
    lines: list[SubLine] = Field(default_factory=list, max_length=300)


class Audio(BaseModel):
    model_config = ConfigDict(extra="ignore")

    volume: float = Field(default=100, ge=0, le=200)
    clean_voice: bool = False
    # While a voiceover speaks, the clips' sound and the music drop to DUCK_LEVEL.
    duck: bool = True


DUCK_LEVEL = 0.3


class Voiceover(BaseModel):
    """A recorded voice (VideoProject.voices, by `id`) laid over the reel from `at` seconds
    until it ends (or the reel does)."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=40)
    at: float = Field(default=0, ge=0)
    volume: float = Field(default=100, ge=0, le=200)


MUSIC_FADE_IN = 1.0  # seconds
MUSIC_FADE_OUT = 2.0


class Music(BaseModel):
    """Background music under the reel: the reel's uploaded song (VideoProject.music),
    played from `start` seconds into it and looped if the reel is longer. Fades: in over
    MUSIC_FADE_IN seconds at the start, out over MUSIC_FADE_OUT at the end."""

    model_config = ConfigDict(extra="ignore")

    on: bool = False
    start: float = Field(default=0, ge=0)
    volume: float = Field(default=40, ge=0, le=100)
    fade_in: bool = True
    fade_out: bool = True


class EditList(BaseModel):
    model_config = ConfigDict(extra="ignore")

    version: Literal[1] = 1
    segments: list[Segment] = Field(default_factory=list, max_length=60)
    adjust: Adjust = Field(default_factory=Adjust)
    auto_enhance: bool = False
    look: Look = Field(default_factory=Look)
    crop: Crop = Field(default_factory=Crop)
    hook: Hook = Field(default_factory=Hook)
    cutaways: list[Cutaway] = Field(default_factory=list, max_length=30)
    texts: list[TextItem] = Field(default_factory=list, max_length=30)
    subtitles: Subtitles = Field(default_factory=Subtitles)
    audio: Audio = Field(default_factory=Audio)
    music: Music = Field(default_factory=Music)
    voiceovers: list[Voiceover] = Field(default_factory=list, max_length=10)
    cover_time: float | None = Field(default=None, ge=0)  # seconds into the finished reel

    @property
    def length(self) -> float:
        return sum(s.length for s in self.segments)


# Each look nudges the sliders; strength 100 = the full nudge. Mirrored in looks.ts.
LOOKS: dict[str, dict[str, float]] = {
    "natural": {},
    "warm": {"brightness": 4, "contrast": 6, "saturation": 12, "warmth": 40},
    "cool": {"contrast": 5, "saturation": -6, "warmth": -40},
    "vivid": {"contrast": 18, "saturation": 45},
    "pastel": {"brightness": 10, "contrast": -22, "saturation": -30, "warmth": 8},
    "bw": {"contrast": 12, "saturation": -100},
    "film": {"brightness": 3, "contrast": -10, "saturation": -20, "warmth": 15},
}


FPS = 30
MIN_WINDOW = 0.2  # a cutaway squeezed shorter than this is left out


def on_frame(x: float) -> float:
    """Seconds rounded to a whole frame, so the pieces of the picture add up exactly."""
    return round(x * FPS) / FPS


@dataclass(frozen=True)
class Cut:
    """One piece of the finished reel's picture: `start`..`end` seconds of a clip at `speed`
    (a part of a main piece, or a cutaway). A piece that comes in with a transition carries
    `tail`: what the piece before shows next (its clip, on from where it was cut), which
    gives way over the first `transition_seconds` of this one."""

    clip_id: str
    start: float
    end: float
    speed: float = 1.0
    cutaway: bool = False
    transition: Transition = "none"
    transition_seconds: float = 0.0
    tail: "Cut | None" = None

    @property
    def length(self) -> float:
        return (self.end - self.start) / self.speed


def transition_length(seg: Segment) -> float:
    """How long the transition into `seg` lasts: TRANSITION_SECONDS, or less on a very
    short piece."""
    return on_frame(min(TRANSITION_SECONDS, seg.length - 1 / FPS))


def transitions(edit: EditList) -> dict[int, tuple[float, float]]:
    """Segment index -> (reel second it starts at, length) for each transition that plays.
    One is left out where a cutaway shows at that join (or right up to it): the picture
    there is the cutaway's, not the piece before."""
    windows = cutaway_windows(edit)
    out: dict[int, tuple[float, float]] = {}
    t = 0.0
    for i, seg in enumerate(edit.segments):
        if i > 0 and seg.transition != "none":
            d = transition_length(seg)
            near = any(a < t + d and b > t - 0.5 / FPS for a, b, _c in windows)
            if d >= 0.1 and not near:
                out[i] = (t, d)
        t += seg.length
    return out


def cutaway_windows(edit: EditList) -> list[tuple[float, float, Cutaway]]:
    """Where each cutaway shows (reel seconds), in time order, on whole frames and inside
    the reel. One that starts before the previous one ends starts where it ends instead
    (they never sit on top of each other); one left shorter than MIN_WINDOW is dropped."""
    total = on_frame(edit.length)
    out: list[tuple[float, float, Cutaway]] = []
    for c in sorted(edit.cutaways, key=lambda c: c.at):
        a = on_frame(max(c.at, out[-1][1] if out else 0.0))
        b = min(on_frame(c.at + c.length), total)
        if b - a >= MIN_WINDOW:
            out.append((a, b, c))
    return out


def subtitle_windows(edit: EditList) -> list[tuple[float, float, str]]:
    """Where each subtitle line shows (reel seconds, on whole frames), in time order. A line
    shows wherever the part of its clip it covers is in the reel (twice if that part is
    used twice); a line that starts before the one before it ends pushes that one's end back
    (lines never stack); one left shorter than MIN_WINDOW is dropped. Empty when off."""
    subs = edit.subtitles
    if not subs.on:
        return []
    starts: list[tuple[float, Segment]] = []
    t = 0.0
    for seg in edit.segments:
        starts.append((t, seg))
        t += seg.length
    total = on_frame(t)
    found: list[tuple[float, float, str]] = []
    for line in subs.lines:
        if not line.text:
            continue
        lo_c, hi_c = line.start + subs.shift, line.end + subs.shift
        for at, seg in starts:
            if seg.clip_id != line.clip_id:
                continue
            lo, hi = max(lo_c, seg.start), min(hi_c, seg.end)
            if hi - lo <= 0:
                continue
            a = on_frame(at + (lo - seg.start) / seg.speed)
            b = min(on_frame(at + (hi - seg.start) / seg.speed), total)
            found.append((a, b, line.text))
    found.sort(key=lambda w: (w[0], w[1]))
    out: list[tuple[float, float, str]] = []
    for a, b, text in found:
        if out and out[-1][1] > a:
            pa, _pb, ptext = out[-1]
            out[-1] = (pa, a, ptext)
            if a - pa < MIN_WINDOW:
                out.pop()
        if b - a >= MIN_WINDOW:
            out.append((a, b, text))
    return out


def picture_plan(edit: EditList) -> list[Cut]:
    """The picture of the finished reel, piece by piece: the main pieces, with each
    cutaway's window showing the cutaway clip instead, and the transitions between pieces. The
    sound is not in this plan; it is always the main pieces', so a voice carries on under
    a cutaway (and cuts straight across a transition)."""
    spans: list[tuple[float, float, int, Segment]] = []
    t = 0.0
    for i, seg in enumerate(edit.segments):
        spans.append((t, t + seg.length, i, seg))
        t += seg.length
    joins = transitions(edit)
    out: list[Cut] = []

    def main(a: float, b: float) -> None:
        for sa, sb, i, seg in spans:
            lo, hi = max(a, sa), min(b, sb)
            if hi - lo < 0.5 / FPS:  # slivers under half a frame make no picture
                continue
            kind: Transition = "none"
            d, tail = 0.0, None
            if i in joins and lo - sa < 0.5 / FPS:
                prev = edit.segments[i - 1]
                d = joins[i][1]
                kind = seg.transition
                tail = Cut(prev.clip_id, prev.end, prev.end + d * prev.speed, prev.speed)
            out.append(
                Cut(
                    seg.clip_id,
                    seg.start + (lo - sa) * seg.speed,
                    seg.start + (hi - sa) * seg.speed,
                    seg.speed,
                    transition=kind,
                    transition_seconds=d,
                    tail=tail,
                )
            )

    pos = 0.0
    for a, b, c in cutaway_windows(edit):
        main(pos, a)
        out.append(Cut(c.clip_id, c.start, c.start + (b - a), 1.0, cutaway=True))
        pos = b
    main(pos, t)
    return out


def combined(edit: EditList) -> Adjust:
    """The sliders plus the look at its strength, kept within range."""
    nudge = LOOKS.get(edit.look.name, {})
    k = edit.look.strength / 100
    a = edit.adjust
    out = {
        name: max(-100.0, min(100.0, getattr(a, name) + nudge.get(name, 0) * k))
        for name in ("brightness", "contrast", "saturation", "warmth")
    }
    return Adjust(**out, sharpness=a.sharpness)
