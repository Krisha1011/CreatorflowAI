"""Image generation behind one interface, like the text LLM (ADR 0004).

`GeminiImageModel` calls Gemini's image models (Nano Banana family) with an optional
reference photo, so a real product photo can be placed into a new scene. `FakeImageModel`
draws a plain picture offline for tests.
"""

import base64
import io
import logging
import time
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Protocol

import httpx
from PIL import Image

from app.ai.llm.provider import LLMError, post_with_retry
from app.core.config import get_settings

log = logging.getLogger(__name__)

# Aspect ratios the model accepts (and the ones we use per platform).
ASPECTS = ("1:1", "4:5", "9:16", "16:9")


class ImageError(LLMError):
    pass


@dataclass
class ImageResult:
    data: bytes
    mime: str
    model: str
    tokens_in: int
    tokens_out: int
    latency_ms: int


class ImageModel(Protocol):
    model_name: str

    async def generate(
        self,
        *,
        prompt: str,
        aspect: str,
        reference: bytes | None = None,
        reference_mime: str | None = None,
    ) -> ImageResult: ...


class GeminiImageModel:
    BASE = "https://generativelanguage.googleapis.com/v1beta"

    def __init__(self, api_key: str, model: str, timeout_s: int) -> None:
        self._key = api_key
        self.model_name = model
        self._timeout = timeout_s

    async def generate(
        self,
        *,
        prompt: str,
        aspect: str,
        reference: bytes | None = None,
        reference_mime: str | None = None,
    ) -> ImageResult:
        parts: list[dict[str, Any]] = []
        if reference is not None:
            parts.append(
                {
                    "inline_data": {
                        "mime_type": reference_mime or "image/jpeg",
                        "data": base64.b64encode(reference).decode(),
                    }
                }
            )
        parts.append({"text": prompt})
        body = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {
                "responseModalities": ["IMAGE"],
                "imageConfig": {"aspectRatio": aspect},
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
                return ImageResult(
                    data=base64.b64decode(inline["data"]),
                    mime=inline.get("mimeType") or inline.get("mime_type") or "image/png",
                    model=self.model_name,
                    tokens_in=int(usage.get("promptTokenCount", 0)),
                    tokens_out=int(usage.get("candidatesTokenCount", 0)),
                    latency_ms=latency,
                )
        reason = cand.get("finishReason") or (data.get("promptFeedback") or {}).get(
            "blockReason", "unknown"
        )
        raise ImageError(f"The image model returned no image (reason: {reason})")


@dataclass
class FakeImageModel:
    """Offline stand-in: a flat picture in the requested shape; records every prompt."""

    model_name: str = "fake-image"
    error: str | None = None
    calls: list[dict[str, Any]] = field(default_factory=list)

    async def generate(
        self,
        *,
        prompt: str,
        aspect: str,
        reference: bytes | None = None,
        reference_mime: str | None = None,
    ) -> ImageResult:
        self.calls.append({"prompt": prompt, "aspect": aspect, "reference": reference is not None})
        if self.error:
            raise ImageError(self.error)
        w, h = (int(x) for x in aspect.split(":"))
        img = Image.new("RGB", (w * 100, h * 100), (205, 190, 240))
        buf = io.BytesIO()
        img.save(buf, "PNG")
        return ImageResult(buf.getvalue(), "image/png", self.model_name, 0, 0, 0)


_override: ImageModel | None = None


def set_image_model(model: ImageModel | None) -> None:
    global _override
    _override = model


@lru_cache
def _default_model() -> ImageModel:
    s = get_settings()
    if s.image_provider == "fake":
        return FakeImageModel()
    if not s.gemini_api_key:
        raise ImageError("No image model is configured: set GEMINI_API_KEY in .env")
    return GeminiImageModel(s.gemini_api_key, s.gemini_image_model, s.image_timeout_s)


def get_image_model() -> ImageModel:
    return _override or _default_model()
