"""Reel editor AI: Gemini watches the reel's preview copies and listens to the speech, then
returns 3 on-screen hooks, a caption and hashtags in the brand voice, best moments and a
cover frame, as strict JSON.

For the caption the speech is only used to write: no transcript is asked for there.
Subtitles are a separate step the person starts (transcribe): Gemini writes what is said
as short timed lines, which are kept in the reel's edit list so the person can fix them.
Videos go up through Gemini's Files API (the preview copies are too big to send inline)
and are deleted from Google after the call.
"""

import asyncio
import logging
import os
import re
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from string import Template
from types import SimpleNamespace
from typing import Any, Protocol, cast

import httpx

from app.ai.guardrails.content_checks import _hashtag_range
from app.ai.llm.provider import LLMError, LLMResult, parse_json, post_with_retry
from app.ai.rag.answer import context_block
from app.ai.rag.retrieval import retrieve
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.modules.brands.models import Brand
from app.modules.brands.service import latest_guidelines
from app.modules.content.generation import build_system_prompt, source_label
from app.modules.content.models import LLMCall

log = logging.getLogger(__name__)

PROMPT_VERSION = "reel_analyse/v1"
PURPOSE = "reel_analyse"
MAX_MOMENTS = 5
HOOK_MAX = 90

_STR = {"type": "STRING"}
_NUM = {"type": "NUMBER"}
_INT = {"type": "INTEGER"}
REEL_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        # Written first, so everything after it is grounded in what the clips show.
        "seen": _STR,
        "title": _STR,
        "has_speech": {"type": "BOOLEAN"},
        "hooks": {"type": "ARRAY", "items": _STR},
        "hook": _STR,
        "body": _STR,
        "cta": _STR,
        "hashtags": {"type": "ARRAY", "items": _STR},
        "alt_text": _STR,
        "best_moments": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {"clip": _INT, "start": _NUM, "end": _NUM, "why": _STR},
                "required": ["clip", "start", "end", "why"],
            },
        },
        "cover": {
            "type": "OBJECT",
            "properties": {"clip": _INT, "time": _NUM},
            "required": ["clip", "time"],
        },
        "sources_used": {"type": "ARRAY", "items": _INT},
    },
    "required": [
        "seen",
        "title",
        "has_speech",
        "hooks",
        "hook",
        "body",
        "cta",
        "hashtags",
        "alt_text",
        "best_moments",
        "cover",
        "sources_used",
    ],
    "propertyOrdering": [
        "seen",
        "title",
        "has_speech",
        "hooks",
        "hook",
        "body",
        "cta",
        "hashtags",
        "alt_text",
        "best_moments",
        "cover",
        "sources_used",
    ],
}

VIDEO_RULES = """The attached videos are the clips of ONE Instagram Reel, in this order:
$clips
Watch them and listen to what is said. Then:
- seen: one or two plain sentences on what the clips really show (who or what, where,
  what happens) and what is said. Only what you can see or hear: no guesses.
THE VIDEO IS THE SUBJECT. Everything below is about what you wrote in `seen`.
$voice_rule
- hooks: exactly 3 different short lines to show ON SCREEN during the first 2-3 seconds,
  each under 60 characters, that make people keep watching. About what the video shows.
- hook, body, cta, hashtags, alt_text: the post caption about what is shown and said.
  If nobody speaks, write from the visuals alone. $hashtag_rule
- best_moments: up to 5 of the strongest parts (clip number, start and end in seconds
  from the start of THAT clip, and a few words on why).
- cover: the single best frame for the cover (clip number and second in that clip).
- title: a short internal name for this reel (under 60 characters).
- has_speech: whether anyone speaks.
Never write out what people say word for word and never return a transcript."""

# Brand documents on: the brand's voice and hashtags, the video as the topic.
BRAND_VOICE_RULE = """Write it in the brand's voice (tone, words, emoji and hashtag style),
but the video stays the topic: do not turn the post into an advert for the brand's products
or services, and never say or hint that the video shows them (or people using them) unless
you can actually see them in it. Never bend the opening line toward the brand's products or
field when the video is about something else. A light, honest link to the brand is fine in
the cta if it fits naturally."""
BRAND_HASHTAG_RULE = """Hashtags: mostly about what is in the video, plus the
  brand's own hashtags as the hashtag policy says."""

# Brand documents off: a general post about the video, nothing from the brand.
GENERAL_VOICE_RULE = """Write it as a friendly, general Instagram post that anyone would
understand. Do not mention, promote or hint at any brand, product or business."""
GENERAL_HASHTAG_RULE = """Hashtags: 3-5 popular, general hashtags about what is in
  the video only; no brand, business or product hashtags."""


class ReelAIError(RuntimeError):
    """The AI step failed; `str()` is a plain message for the person."""


@dataclass(frozen=True)
class VideoInput:
    path: str
    mime: str
    label: str


class VideoAI(Protocol):
    model_name: str

    async def analyse(
        self,
        *,
        system: str,
        user: str,
        videos: list[VideoInput],
        schema: dict[str, Any],
        temperature: float = 0.6,
        max_tokens: int = 2048,
    ) -> LLMResult: ...


class GeminiVideoAI:
    BASE = "https://generativelanguage.googleapis.com"

    def __init__(self, api_key: str, model: str, timeout_s: int = 180) -> None:
        self._key = api_key
        self.model_name = model
        self._timeout = timeout_s

    async def _upload(self, c: httpx.AsyncClient, v: VideoInput) -> dict[str, Any]:
        size = await asyncio.to_thread(os.path.getsize, v.path)
        start = await c.post(
            f"{self.BASE}/upload/v1beta/files",
            headers={
                "x-goog-api-key": self._key,
                "X-Goog-Upload-Protocol": "resumable",
                "X-Goog-Upload-Command": "start",
                "X-Goog-Upload-Header-Content-Length": str(size),
                "X-Goog-Upload-Header-Content-Type": v.mime,
            },
            json={"file": {"display_name": v.label[:100]}},
        )
        url = start.headers.get("x-goog-upload-url")
        if start.status_code >= 400 or not url:
            raise LLMError(f"Video upload refused ({start.status_code})")

        # The AI gets the small 540p preview copy, so reading it whole is fine (and an
        # AsyncClient can't stream from a plain file handle).
        data = await asyncio.to_thread(Path(v.path).read_bytes)
        done = await c.post(
            url,
            headers={
                "Content-Length": str(size),
                "X-Goog-Upload-Offset": "0",
                "X-Goog-Upload-Command": "upload, finalize",
            },
            content=data,
        )
        if done.status_code >= 400:
            raise LLMError(f"Video upload failed ({done.status_code})")
        file: dict[str, Any] = done.json().get("file") or {}
        # Google prepares the video before it can be used (usually a few seconds).
        for _ in range(60):
            if file.get("state") == "ACTIVE":
                return file
            if file.get("state") == "FAILED":
                raise LLMError("Google couldn't read the video")
            await asyncio.sleep(2)
            res = await c.get(
                f"{self.BASE}/v1beta/{file['name']}", headers={"x-goog-api-key": self._key}
            )
            file = res.json()
        raise LLMError("Google took too long to read the video")

    async def _delete(self, c: httpx.AsyncClient, name: str) -> None:
        try:
            await c.delete(f"{self.BASE}/v1beta/{name}", headers={"x-goog-api-key": self._key})
        except httpx.HTTPError:
            log.warning("couldn't delete an uploaded video from Gemini")

    async def analyse(
        self,
        *,
        system: str,
        user: str,
        videos: list[VideoInput],
        schema: dict[str, Any],
        temperature: float = 0.6,
        max_tokens: int = 2048,
    ) -> LLMResult:
        t0 = time.perf_counter()
        uploaded: list[dict[str, Any]] = []
        async with httpx.AsyncClient(timeout=self._timeout) as c:
            try:
                try:
                    for v in videos:
                        uploaded.append(await self._upload(c, v))
                except httpx.HTTPError as exc:
                    raise LLMError(f"Video upload failed: {exc.__class__.__name__}") from exc
                parts: list[dict[str, Any]] = []
                for v, f in zip(videos, uploaded, strict=True):
                    parts += [
                        {"text": f"{v.label}:"},
                        {"file_data": {"mime_type": v.mime, "file_uri": f["uri"]}},
                    ]
                body = {
                    "systemInstruction": {"parts": [{"text": system}]},
                    "contents": [{"role": "user", "parts": [*parts, {"text": user}]}],
                    "generationConfig": {
                        "temperature": temperature,
                        "maxOutputTokens": max_tokens,
                        "thinkingConfig": {"thinkingBudget": 0},
                        # Fewer tokens per frame: plenty for captions, much cheaper.
                        "mediaResolution": "MEDIA_RESOLUTION_LOW",
                        "responseMimeType": "application/json",
                        "responseSchema": schema,
                    },
                }
                url = f"{self.BASE}/v1beta/models/{self.model_name}:generateContent"
                data = await post_with_retry(c, url, body, self._key)
            finally:
                for f in uploaded:
                    await self._delete(c, f["name"])
        try:
            cand = data["candidates"][0]
            text = "".join(p.get("text", "") for p in cand["content"]["parts"])
            parsed = parse_json(text)
        except (KeyError, IndexError, ValueError) as exc:
            reason = (data.get("candidates") or [{}])[0].get("finishReason", "unknown")
            raise LLMError(f"The model returned no usable answer ({reason})") from exc
        usage = data.get("usageMetadata", {})
        return LLMResult(
            data=parsed,
            model=self.model_name,
            tokens_in=int(usage.get("promptTokenCount", 0)),
            tokens_out=int(usage.get("candidatesTokenCount", 0)),
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )


class FakeVideoAI:
    """Tests: records the call and returns a fixed answer."""

    def __init__(self, data: dict[str, Any] | None = None, error: str | None = None) -> None:
        self.model_name = "fake-video"
        self.data = data or {}
        self.error = error
        self.calls: list[dict[str, Any]] = []

    async def analyse(
        self,
        *,
        system: str,
        user: str,
        videos: list[VideoInput],
        schema: dict[str, Any],
        temperature: float = 0.6,
        max_tokens: int = 2048,
    ) -> LLMResult:
        self.calls.append({"system": system, "user": user, "videos": len(videos), "schema": schema})
        if self.error:
            raise LLMError(self.error)
        return LLMResult(
            data=self.data, model=self.model_name, tokens_in=1000, tokens_out=200, latency_ms=1
        )


_override: VideoAI | None = None


def set_video_ai(ai: VideoAI | None) -> None:
    global _override
    _override = ai


def get_video_ai() -> VideoAI:
    if _override:
        return _override
    s = get_settings()
    if s.llm_provider == "fake":
        return FakeVideoAI()
    if not s.gemini_api_key:
        raise ReelAIError("AI suggestions are off: no Gemini key is set up.")
    return GeminiVideoAI(s.gemini_api_key, s.gemini_model)


# ---------------- reading the answer ----------------
def _clean(text: Any, limit: int) -> str:
    return " ".join(str(text or "").split())[:limit]


def _clip_at(
    clips: list[dict[str, Any]], number: Any, t: Any
) -> tuple[dict[str, Any], float] | None:
    try:
        i, sec = int(number) - 1, float(t)
    except (TypeError, ValueError):
        return None
    if not 0 <= i < len(clips):
        return None
    dur = float(clips[i].get("duration") or 0)
    return clips[i], max(0.0, min(sec, dur))


def parse_reel_ai(data: dict[str, Any], clips: list[dict[str, Any]]) -> dict[str, Any]:
    """The model's JSON -> what the editor shows. Out-of-range times are clamped or
    dropped, hooks are de-duplicated and shortened. Raises ReelAIError when there is
    nothing usable."""
    if not isinstance(data, dict):
        raise ReelAIError("The AI's answer couldn't be read. Try again.")
    hooks: list[str] = []
    for h in data.get("hooks") or []:
        text = _clean(h, HOOK_MAX)
        if text and text.lower() not in (x.lower() for x in hooks):
            hooks.append(text)
    hooks = hooks[:3]
    caption: dict[str, Any] = {
        "hook": _clean(data.get("hook"), 500),
        "body": str(data.get("body") or "").strip()[:5000],
        "cta": _clean(data.get("cta"), 500),
        "hashtags": [_clean(t, 60) for t in data.get("hashtags") or [] if _clean(t, 60)][:30],
        "alt_text": _clean(data.get("alt_text"), 1000) or None,
    }
    if not hooks and caption["hook"]:
        hooks = [caption["hook"][:HOOK_MAX]]
    if not hooks and not caption["body"]:
        raise ReelAIError("The AI didn't suggest anything for this video. Try again.")
    moments = []
    for m in data.get("best_moments") or []:
        if not isinstance(m, dict):
            continue
        a = _clip_at(clips, m.get("clip"), m.get("start"))
        b = _clip_at(clips, m.get("clip"), m.get("end"))
        if not a or not b or b[1] - a[1] < 0.5:
            continue
        moments.append(
            {
                "clip_id": a[0]["id"],
                "start": round(a[1], 2),
                "end": round(b[1], 2),
                "why": _clean(m.get("why"), 120),
            }
        )
    cover = None
    raw_cover = data.get("cover")
    if isinstance(raw_cover, dict):
        at = _clip_at(clips, raw_cover.get("clip"), raw_cover.get("time"))
        if at:
            cover = {"clip_id": at[0]["id"], "time": round(at[1], 2)}
    sources = [int(i) for i in data.get("sources_used") or [] if isinstance(i, int | float)]
    return {
        "title": _clean(data.get("title"), 60),
        "has_speech": bool(data.get("has_speech")),
        "hooks": hooks,
        "caption": caption,
        "best_moments": moments[:MAX_MOMENTS],
        "cover": cover,
        "sources_used": sources,
    }


# ---------------- brand-free writing ----------------
GENERAL_SYSTEM = """You write Instagram Reel captions and on-screen hooks.
Write ONLY from the attached video, as a friendly, general post that anyone would
understand. No brand's voice, name, products or hashtags.
Never make these claims: $claims_to_avoid
Hashtags: $hashtag_count general hashtags about what is in the video.
Keep the whole caption under 2200 characters. Reply with JSON only."""


def hashtag_count(policy: str) -> str:
    """How many hashtags the brand's checks allow ('3-5' when the policy gives no number)."""
    lo, hi = _hashtag_range(policy) or (3, 5)
    return f"{max(lo, 1)}-{hi}"


def general_system(g: Any) -> str:
    """Brand documents off: nothing from the brand but the claims it must never make."""
    return Template(GENERAL_SYSTEM).safe_substitute(
        claims_to_avoid=", ".join(g.claims_to_avoid) or "none",
        hashtag_count=hashtag_count(g.hashtag_policy or ""),
    )


def _squash(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def drop_brand_hashtags(tags: list[str], brand: Brand) -> list[str]:
    """Remove hashtags built from the brand's name or web address."""
    marks = {_squash(brand.name)}
    if brand.website:
        host = re.sub(r"^(https?://)?(www\.)?", "", brand.website.lower()).split("/")[0]
        marks.add(_squash(host.split(".")[0]))
    marks = {m for m in marks if len(m) >= 4}
    return [t for t in tags if not any(m in _squash(t) for m in marks)]


# ---------------- the step ----------------
async def _log(
    workspace_id: uuid.UUID,
    model: str,
    res: LLMResult | None,
    error: str | None = None,
    *,
    purpose: str = PURPOSE,
    prompt_version: str = PROMPT_VERSION,
) -> None:
    s = get_settings()
    cost = (
        round(
            res.tokens_in * s.llm_price_in_per_m / 1e6
            + res.tokens_out * s.llm_price_out_per_m / 1e6,
            6,
        )
        if res
        else 0
    )
    async with get_sessionmaker()() as db:
        db.add(
            LLMCall(
                workspace_id=workspace_id,
                node="reel_editor",
                purpose=purpose,
                model=res.model if res else model,
                prompt_version=prompt_version,
                tokens_in=res.tokens_in if res else 0,
                tokens_out=res.tokens_out if res else 0,
                cost_usd=cost,
                latency_ms=res.latency_ms if res else 0,
                status="error" if error else "ok",
                error=(error or None) and error[:500],
            )
        )
        await db.commit()


async def analyse(
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    clips: list[dict[str, Any]],
    videos: list[VideoInput],
    use_documents: bool = True,
) -> dict[str, Any]:
    """Run the AI on the reel's preview copies. Returns parse_reel_ai's dict plus the
    sources it used; raises ReelAIError with a plain message. With `use_documents` off,
    no uploaded brand files are read: the brand profile alone, like a post."""
    async with get_sessionmaker()() as db:
        brand = await db.get(Brand, brand_id)
        if brand is None:
            raise ReelAIError("The brand wasn't found.")
        g = await latest_guidelines(db, workspace_id, brand_id)
        passages = (
            await retrieve(
                db,
                workspace_id=workspace_id,
                brand_id=brand_id,
                query=f"{brand.name} products, offers and story for an Instagram Reel caption",
                k=5,
                exclude_flagged=True,
            )
            if use_documents
            else []
        )
    if use_documents:
        # The brand's voice and hashtags, the same rules posts are written with (format
        # "reel"); build_system_prompt only reads the request's format and platform.
        req = cast(Any, SimpleNamespace(format="reel", platform="instagram"))
        system = build_system_prompt(brand, g, req)
        rules = {"voice_rule": BRAND_VOICE_RULE, "hashtag_rule": BRAND_HASHTAG_RULE}
    else:
        # A general post about the video: no brand voice, no brand hashtags.
        system = general_system(g)
        rules = {"voice_rule": GENERAL_VOICE_RULE, "hashtag_rule": GENERAL_HASHTAG_RULE}
    lines = "\n".join(
        f"Clip {i}: {float(c.get('duration') or 0):.1f} seconds" for i, c in enumerate(clips, 1)
    )
    user = Template(VIDEO_RULES).safe_substitute(clips=lines, **rules)
    if passages:
        user = f"{context_block(passages)}\n\n{user}"
    ai = get_video_ai()
    try:
        res = await ai.analyse(system=system, user=user, videos=videos, schema=REEL_SCHEMA)
    except LLMError as exc:
        await _log(workspace_id, ai.model_name, None, str(exc))
        log.warning("reel AI failed: %s", exc)
        raise ReelAIError(
            "The AI couldn't look at the video right now. You can still edit and make the "
            "reel; try the suggestions again in a minute."
        ) from exc
    await _log(workspace_id, ai.model_name, res)
    out = parse_reel_ai(res.data, clips)
    if not use_documents:
        out["caption"]["hashtags"] = drop_brand_hashtags(out["caption"]["hashtags"], brand)
    used = [passages[i - 1] for i in dict.fromkeys(out["sources_used"]) if 1 <= i <= len(passages)]
    out["sources"] = [{"chunk_id": str(p.chunk_id), "label": source_label(p)} for p in used]
    out["model"] = res.model
    return out


# ---------------- subtitles ----------------
SUBS_PURPOSE = "reel_subtitles"
SUBS_PROMPT_VERSION = "reel_subtitles/v1"
SUB_CHARS = 42  # per line, so a line fits on a phone in two short rows at most
MAX_SUB_LINES = 300
SUBS_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "lines": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {"clip": _INT, "start": _NUM, "end": _NUM, "text": _STR},
                "required": ["clip", "start", "end", "text"],
                "propertyOrdering": ["clip", "start", "end", "text"],
            },
        }
    },
    "required": ["lines"],
}
SUBS_SYSTEM = """You write subtitles for short videos. You write down exactly what people
say, in the language they say it, with correct spelling and light punctuation. You never
add, translate, summarise or describe sounds. Reply with JSON only."""
SUBS_RULES = """The attached videos are the clips of ONE Instagram Reel, in this order:
$clips
Write subtitles for everything that is said, clip by clip:
- lines: one entry per short subtitle line: the clip number, start and end in seconds from
  the start of THAT clip (when the words are heard), and the words.
- Each line at most $chars characters: split long sentences into several lines at natural
  pauses. Lines follow each other in time and never overlap.
- Exactly the words said, in the spoken language and its usual script. No speaker names,
  no sound descriptions such as [music], no emoji.
- Song lyrics or background music are not subtitled.
- If nobody speaks in a clip, write no lines for it. If nobody speaks at all, lines is []."""


def parse_subtitles(data: Any, clips: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The model's lines -> SubLine dicts (clip time, rounded), in order. Lines with no
    words, an unknown clip or no length are dropped; times are clamped into the clip."""
    if not isinstance(data, dict):
        raise ReelAIError("The AI's answer couldn't be read. Try again.")
    out: list[dict[str, Any]] = []
    for item in data.get("lines") or []:
        if not isinstance(item, dict):
            continue
        text = _clean(item.get("text"), 90)
        a = _clip_at(clips, item.get("clip"), item.get("start"))
        b = _clip_at(clips, item.get("clip"), item.get("end"))
        if not text or not a or not b or b[1] - a[1] < 0.2:
            continue
        out.append(
            {
                "id": f"sub-{uuid.uuid4().hex[:8]}",
                "clip_id": a[0]["id"],
                "start": round(a[1], 2),
                "end": round(b[1], 2),
                "text": text,
            }
        )
    order = {c["id"]: i for i, c in enumerate(clips)}
    out.sort(key=lambda x: (order[x["clip_id"]], x["start"]))
    return out[:MAX_SUB_LINES]


async def transcribe(
    *, workspace_id: uuid.UUID, clips: list[dict[str, Any]], videos: list[VideoInput]
) -> list[dict[str, Any]]:
    """Timed subtitle lines for the reel's clips (clip time), in the spoken language.
    An empty list when nobody speaks; raises ReelAIError with a plain message."""
    lines = "\n".join(
        f"Clip {i}: {float(c.get('duration') or 0):.1f} seconds" for i, c in enumerate(clips, 1)
    )
    user = Template(SUBS_RULES).safe_substitute(clips=lines, chars=SUB_CHARS)
    ai = get_video_ai()
    try:
        res = await ai.analyse(
            system=SUBS_SYSTEM,
            user=user,
            videos=videos,
            schema=SUBS_SCHEMA,
            temperature=0.0,
            max_tokens=8192,
        )
    except LLMError as exc:
        await _log(
            workspace_id,
            ai.model_name,
            None,
            str(exc),
            purpose=SUBS_PURPOSE,
            prompt_version=SUBS_PROMPT_VERSION,
        )
        log.warning("reel subtitles failed: %s", exc)
        raise ReelAIError(
            "The AI couldn't listen to the video right now. Try making subtitles again in a minute."
        ) from exc
    await _log(
        workspace_id,
        ai.model_name,
        res,
        purpose=SUBS_PURPOSE,
        prompt_version=SUBS_PROMPT_VERSION,
    )
    return parse_subtitles(res.data, clips)
