import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app.core.signing import signed_url
from app.modules.content.schemas import DraftPayload
from app.video.edit import EditList

API = "/api/v1"
_REQUIRED = ConfigDict(from_attributes=True, json_schema_serialization_defaults_required=True)


def reel_file_url(project_id: uuid.UUID | str, name: str) -> str:
    """Signed link to one of a reel's files (preview copy, thumbnail, final MP4, cover)."""
    return signed_url(f"{API}/media/reels/{project_id}/{name}")


class ClipRead(BaseModel):
    model_config = _REQUIRED

    id: str
    project_id: str
    name: str
    size: int
    duration: float
    fps: float
    width: int
    height: int
    hdr: bool = False
    has_audio: bool = True
    ready: bool = False  # its preview copy and thumbnails are made
    thumbs: int = 0

    @computed_field  # type: ignore[prop-decorator]
    @property
    def preview_url(self) -> str | None:
        return reel_file_url(self.project_id, f"preview-{self.id}") if self.ready else None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def thumb_urls(self) -> list[str]:
        return [reel_file_url(self.project_id, f"thumb-{self.id}-{i}") for i in range(self.thumbs)]


class MusicRead(BaseModel):
    """The reel's uploaded background song (how it plays is in edit.music)."""

    model_config = _REQUIRED

    id: str
    name: str
    duration: float
    url: str


class VoiceRead(BaseModel):
    """A recorded voiceover (where it plays is in edit.voiceovers)."""

    model_config = _REQUIRED

    id: str
    name: str
    duration: float
    url: str


class BestMoment(BaseModel):
    model_config = _REQUIRED

    clip_id: str
    start: float
    end: float
    why: str = ""


class CoverPick(BaseModel):
    model_config = _REQUIRED

    clip_id: str
    time: float


class Caption(BaseModel):
    model_config = _REQUIRED

    hook: str = Field(default="", max_length=500)
    body: str = Field(default="", max_length=5000)
    cta: str = Field(default="", max_length=500)
    hashtags: list[str] = Field(default_factory=list, max_length=30)
    alt_text: str | None = Field(default=None, max_length=1000)


class ReelAI(BaseModel):
    model_config = _REQUIRED

    hooks: list[str] = Field(default_factory=list)
    caption: Caption = Field(default_factory=Caption)
    best_moments: list[BestMoment] = Field(default_factory=list)
    cover: CoverPick | None = None
    has_speech: bool = False


RenderStatus = Literal["idle", "queued", "rendering", "done", "failed"]
ReelStatus = Literal["uploading", "preparing", "ready", "failed", "draft", "building"]


class SceneSource(BaseModel):
    """Where an AI reel scene's picture came from."""

    model_config = _REQUIRED

    kind: Literal["photo", "product", "page", "stock", "ai", "card"]
    name: str = ""
    page: str | None = None  # a stock video's Pexels page


class SceneRead(BaseModel):
    """One scene of an AI reel's script."""

    model_config = _REQUIRED

    id: str
    say: str
    say_roman: str = ""
    on_screen: str = ""
    visual: str = ""
    search: str = ""
    product: bool = False
    source: SceneSource | None = None


class PhotoRead(BaseModel):
    """A product photo the person uploaded with an AI reel."""

    model_config = _REQUIRED

    id: str
    name: str = ""
    url: str


class PlanRead(BaseModel):
    """An AI reel: what was asked for, its script and how far making it has got."""

    model_config = _REQUIRED

    prompt: str
    link: str | None = None
    photos: list[PhotoRead] = Field(default_factory=list)
    seconds: int
    voice: str
    language: str
    style: str
    script_status: Literal["writing", "ready", "failed"]
    script_error: str | None = None
    page_title: str | None = None
    page_error: str | None = None
    title: str = ""
    hook: str = ""
    scenes: list[SceneRead] = Field(default_factory=list)
    caption: Caption | None = None
    build_status: Literal["idle", "building", "done", "failed"] = "idle"
    build_step: str = ""
    build_progress: int = 0
    build_error: str | None = None
    cost_usd: float = 0.0


class ReelRead(BaseModel):
    model_config = _REQUIRED

    id: uuid.UUID
    brand_id: uuid.UUID
    content_id: uuid.UUID | None
    title: str
    use_documents: bool
    status: ReelStatus
    error: str | None
    kind: Literal["upload", "ai"] = "upload"
    plan: PlanRead | None = None
    clips: list[ClipRead]
    edit: EditList
    ai_status: Literal["waiting", "running", "done", "failed", "off"]
    ai: ReelAI
    ai_error: str | None
    subs_status: Literal["idle", "running", "done", "failed"] = "idle"
    subs_error: str | None = None
    render_status: RenderStatus
    render_progress: int
    render_error: str | None
    output_url: str | None = None
    cover_url: str | None = None
    duration: float | None = None
    rendered_at: datetime | None
    raw_deleted: bool = False
    music: MusicRead | None = None
    voices: list[VoiceRead] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class ReelList(BaseModel):
    items: list[ReelRead]


class ReelCreate(BaseModel):
    brand_id: uuid.UUID
    title: str = Field(default="", max_length=200)
    # Off: the AI writes from the brand profile only, without reading the uploaded files.
    use_documents: bool = True


class ReelPatch(BaseModel):
    """Save the editor: the edit list and/or the post text (before the reel is made)."""

    title: str | None = Field(default=None, max_length=200)
    use_documents: bool | None = None
    edit: EditList | None = None
    caption: Caption | None = None


def _music(p: Any) -> MusicRead | None:
    m = getattr(p, "music", None)
    if not m or p.raw_deleted_at is not None:
        return None
    return MusicRead(
        id=m["id"],
        name=m["name"],
        duration=float(m["duration"]),
        url=reel_file_url(p.id, f"music-{m['id']}"),
    )


def _voices(p: Any) -> list[VoiceRead]:
    if p.raw_deleted_at is not None:
        return []
    return [
        VoiceRead(
            id=v["id"],
            name=v["name"],
            duration=float(v["duration"]),
            url=reel_file_url(p.id, f"voice-{v['id']}"),
        )
        for v in getattr(p, "voices", None) or []
    ]


def _plan(p: Any) -> PlanRead | None:
    plan = getattr(p, "plan", None)
    if getattr(p, "kind", None) != "ai" or not plan:
        return None
    page = plan.get("page") or {}
    return PlanRead.model_validate(
        {
            **{k: v for k, v in plan.items() if k in PlanRead.model_fields},
            "page_title": page.get("title"),
            "photos": [
                {
                    "id": ph["id"],
                    "name": ph.get("name") or "",
                    "url": reel_file_url(p.id, f"photo-{ph['id']}"),
                }
                for ph in plan.get("photos") or []
            ],
            "build_progress": int(plan.get("build_progress") or 0),
            "cost_usd": round(float(plan.get("cost_usd") or 0), 4),
        }
    )


def to_read(p: Any) -> ReelRead:
    ai = dict(p.ai or {})
    kept = p.raw_deleted_at is None
    clips = [
        {**c, "project_id": str(p.id), "ready": bool(c.get("preview_key")) and kept}
        for c in p.clips or []
    ]
    done = p.output_key is not None
    meta = p.output_meta or {}
    return ReelRead(
        id=p.id,
        brand_id=p.brand_id,
        content_id=p.content_id,
        title=p.title,
        use_documents=p.use_documents is not False,
        status=p.status,
        error=p.error,
        kind=getattr(p, "kind", None) or "upload",
        plan=_plan(p),
        clips=[ClipRead.model_validate(c) for c in clips],
        edit=EditList.model_validate(p.edit or {}),
        ai_status=p.ai_status,
        ai=ReelAI.model_validate(
            {
                k: ai[k]
                for k in ("hooks", "caption", "best_moments", "cover", "has_speech")
                if k in ai
            }
        ),
        ai_error=p.ai_error,
        subs_status=p.subs_status or "idle",
        subs_error=p.subs_error,
        render_status=p.render_status,
        render_progress=p.render_progress,
        render_error=p.render_error,
        output_url=reel_file_url(p.id, f"output-{meta.get('version', 0)}") if done else None,
        cover_url=reel_file_url(p.id, f"cover-{meta.get('version', 0)}") if p.cover_key else None,
        duration=meta.get("duration"),
        rendered_at=p.rendered_at,
        raw_deleted=p.raw_deleted_at is not None,
        music=_music(p),
        voices=_voices(p),
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


def caption_payload(caption: Caption) -> DraftPayload:
    return DraftPayload(
        hook=caption.hook,
        body=caption.body,
        cta=caption.cta,
        hashtags=caption.hashtags,
        alt_text=caption.alt_text,
    )


# ---------------- AI reels ----------------
class AIReelCreate(BaseModel):
    brand_id: uuid.UUID
    prompt: str = Field(min_length=3, max_length=1500)
    link: str | None = Field(default=None, max_length=500)
    seconds: Literal[15, 30, 60] = 30
    voice: Literal["female_clear", "female_light", "male_upbeat", "male_calm"] = "female_clear"
    language: Literal["en", "hi", "hinglish"] = "en"
    style: Literal["bold", "clean", "playful"] = "bold"
    # Off: written from the brand profile and the link only, not the uploaded documents.
    use_documents: bool = True


class SceneIn(BaseModel):
    """A scene as the person left it. A scene without an id is a new one."""

    id: str | None = Field(default=None, max_length=40)
    say: str = Field(min_length=1, max_length=400)
    say_roman: str = Field(default="", max_length=400)
    on_screen: str = Field(default="", max_length=40)
    visual: str = Field(default="", max_length=400)
    search: str = Field(default="", max_length=60)
    product: bool = False


class ScriptPatch(BaseModel):
    """Changes to an AI reel's script (and how it sounds) before it's made."""

    title: str | None = Field(default=None, max_length=60)
    hook: str | None = Field(default=None, max_length=50)
    scenes: list[SceneIn] | None = Field(default=None, min_length=2, max_length=10)
    caption: Caption | None = None
    voice: Literal["female_clear", "female_light", "male_upbeat", "male_calm"] | None = None
    style: Literal["bold", "clean", "playful"] | None = None


class Choice(BaseModel):
    id: str
    label: str


class AIReelSettings(BaseModel):
    """Whether AI reels are on, and the choices the form offers."""

    model_config = _REQUIRED

    enabled: bool
    stock_videos: bool
    max_photos: int
    monthly_limit: int
    used_this_month: int
    voices: list[Choice]
    languages: list[Choice]
    styles: list[Choice]
    lengths: list[int]
