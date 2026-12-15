"""The edit list: everything the person changed in the Reel editor, as one JSON object.

The browser plays it live (CSS filters, an overlay, trimming during playback); the
worker turns the same object into one ffmpeg command (app.video.render). Colour values
are in slider units (-100..100) so both sides read them the same way; LOOKS is mirrored
in frontend/src/features/reels/looks.ts.
"""

import re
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
SLIDER = Field(default=0, ge=-100, le=100)


class Segment(BaseModel):
    """One piece of the timeline: part of an uploaded clip, in the order shown."""

    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=40)
    clip_id: str = Field(min_length=1, max_length=40)
    start: float = Field(ge=0)  # seconds into the clip
    end: float = Field(gt=0)
    speed: float = 1.0  # one of SPEEDS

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


class Hook(BaseModel):
    """The words shown at the start of the reel; y is the text's centre (0 top, 1 bottom)."""

    model_config = ConfigDict(extra="ignore")

    on: bool = True
    text: str = Field(default="", max_length=90)
    y: float = Field(default=0.2, ge=0.05, le=0.95)
    seconds: float = Field(default=3.0, ge=1, le=5)
    # How it looks (mirrored in frontend/src/features/reels/hookStyles.ts).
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


class Audio(BaseModel):
    model_config = ConfigDict(extra="ignore")

    volume: float = Field(default=100, ge=0, le=200)
    clean_voice: bool = False


class EditList(BaseModel):
    model_config = ConfigDict(extra="ignore")

    version: Literal[1] = 1
    segments: list[Segment] = Field(default_factory=list, max_length=60)
    adjust: Adjust = Field(default_factory=Adjust)
    auto_enhance: bool = False
    look: Look = Field(default_factory=Look)
    crop: Crop = Field(default_factory=Crop)
    hook: Hook = Field(default_factory=Hook)
    audio: Audio = Field(default_factory=Audio)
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
