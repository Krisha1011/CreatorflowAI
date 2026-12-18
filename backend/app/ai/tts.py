"""Text-to-speech for AI reels: Gemini's TTS model reads a line in one of a few voices.

The model returns raw 16-bit mono PCM at 24 kHz; the reel maker turns it into M4A with
ffmpeg (app.video.render.pcm_voice_command). Tests and offline runs use FakeTTS, which
returns quiet PCM about as long as the words would take to say.
"""

import base64
import time
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Literal, Protocol

import httpx

from app.ai.llm.provider import LLMError, post_with_retry
from app.core.config import get_settings

# The voices the person can pick: name -> (Gemini voice, label).
VOICES: dict[str, tuple[str, str]] = {
    "female_clear": ("Kore", "Female, clear"),
    "female_light": ("Aoede", "Female, light"),
    "male_upbeat": ("Puck", "Male, upbeat"),
    "male_calm": ("Charon", "Male, calm"),
}
VoiceName = Literal["female_clear", "female_light", "male_upbeat", "male_calm"]
SAMPLE_RATE = 24000
AUDIO_TOKENS_PER_SECOND = 25


class TTSError(LLMError):
    pass


@dataclass
class Speech:
    pcm: bytes  # 16-bit little-endian mono at SAMPLE_RATE
    model: str
    tokens_in: int
    tokens_out: int
    latency_ms: int

    @property
    def seconds(self) -> float:
        return len(self.pcm) / 2 / SAMPLE_RATE


class TTS(Protocol):
    model_name: str

    async def speak(self, *, text: str, voice: VoiceName, style: str = "") -> Speech: ...


def _prompt(text: str, style: str) -> str:
    # Gemini TTS follows a short spoken-style instruction before the words.
    return f"{style.strip()}: {text}" if style.strip() else text


class GeminiTTS:
    BASE = "https://generativelanguage.googleapis.com/v1beta"

    def __init__(self, api_key: str, model: str, timeout_s: int) -> None:
        self._key = api_key
        self.model_name = model
        self._timeout = timeout_s

    async def speak(self, *, text: str, voice: VoiceName, style: str = "") -> Speech:
        body: dict[str, Any] = {
            "contents": [{"role": "user", "parts": [{"text": _prompt(text, style)}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": VOICES[voice][0]}}
                },
            },
        }
        url = f"{self.BASE}/models/{self.model_name}:generateContent"
        t0 = time.perf_counter()
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            data = await post_with_retry(client, url, body, self._key)
        latency = int((time.perf_counter() - t0) * 1000)
        cand = (data.get("candidates") or [{}])[0]
        for part in (cand.get("content") or {}).get("parts", []):
            inline = part.get("inlineData") or part.get("inline_data")
            if inline and inline.get("data"):
                usage = data.get("usageMetadata", {})
                return Speech(
                    pcm=base64.b64decode(inline["data"]),
                    model=self.model_name,
                    tokens_in=int(usage.get("promptTokenCount", 0)),
                    tokens_out=int(usage.get("candidatesTokenCount", 0)),
                    latency_ms=latency,
                )
        reason = cand.get("finishReason") or "unknown"
        raise TTSError(f"The voice model returned no audio (reason: {reason})")


@dataclass
class FakeTTS:
    """Offline stand-in: silence about as long as the words take to say (0.4 s a word,
    1 s at least); records every call."""

    model_name: str = "fake-tts"
    error: str | None = None
    calls: list[dict[str, Any]] = field(default_factory=list)

    async def speak(self, *, text: str, voice: VoiceName, style: str = "") -> Speech:
        self.calls.append({"text": text, "voice": voice, "style": style})
        if self.error:
            raise TTSError(self.error)
        seconds = max(1.0, 0.4 * len(text.split()))
        return Speech(b"\0\0" * int(seconds * SAMPLE_RATE), self.model_name, 0, 0, 0)


_override: TTS | None = None


def set_tts(tts: TTS | None) -> None:
    global _override
    _override = tts


@lru_cache
def _default_tts() -> TTS:
    s = get_settings()
    if s.tts_provider == "fake":
        return FakeTTS()
    if not s.gemini_api_key:
        raise TTSError("No voice model is configured: set GEMINI_API_KEY in .env")
    return GeminiTTS(s.gemini_api_key, s.gemini_tts_model, s.tts_timeout_s)


def get_tts() -> TTS:
    return _override or _default_tts()


def cost_usd(speech: Speech) -> float:
    s = get_settings()
    out = speech.tokens_out or round(speech.seconds * AUDIO_TOKENS_PER_SECOND)
    return round(
        speech.tokens_in * s.tts_price_in_per_m / 1e6 + out * s.tts_price_out_per_m / 1e6, 6
    )
