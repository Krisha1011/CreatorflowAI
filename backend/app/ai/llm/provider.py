"""Generation LLM behind one interface (ADR 0004).

`GeminiLLM` calls the Gemini REST API (`generateContent`) with a separate system
instruction and JSON-schema structured output. With `web_search=True` the model may
also search Google first (grounding), and the pages it used come back in `web_sources`.
`FakeLLM` returns canned output for tests. Agent/feature code depends only on `LLM`, so another provider can be added as an
adapter without touching callers.
"""

import asyncio
import base64
import json
import logging
import time
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Protocol

import httpx

from app.core.config import get_settings

log = logging.getLogger(__name__)

RETRIES = 4  # attempts per call, for transient errors


class LLMError(RuntimeError):
    pass


@dataclass
class LLMResult:
    data: dict[str, Any]
    model: str
    tokens_in: int
    tokens_out: int
    latency_ms: int
    web_sources: list[dict[str, str]] = field(default_factory=list)  # {url, title}
    # Which part of the answer each search result supports: {text, sources: [index]}.
    web_support: list[dict[str, Any]] = field(default_factory=list)
    # Google's "Search suggestions" chips (HTML). Its terms ask apps to show them next to
    # anything built from a grounded answer.
    web_search_html: str = ""


class LLM(Protocol):
    """`images` (bytes, mime type) go to the model next to the text, as data to look at.
    `image_labels` names each one ("Photo 3"), written right before it: a model that has to
    count unlabelled pictures mixes them up. Needed whenever the answer points at one.
    `schema=None` asks for plain text, returned as `data={"text": ...}`: Gemini only
    returns Google Search grounding for answers that aren't forced into JSON."""

    model_name: str

    async def generate_json(
        self,
        *,
        system: str,
        user: str,
        schema: dict[str, Any] | None,
        temperature: float = 0.2,
        max_tokens: int = 1024,
        images: list[tuple[bytes, str]] | None = None,
        image_labels: list[str] | None = None,
        web_search: bool = False,
    ) -> LLMResult: ...


class GeminiLLM:
    BASE = "https://generativelanguage.googleapis.com/v1beta"

    def __init__(self, api_key: str, model: str, timeout_s: int) -> None:
        self._key = api_key
        self.model_name = model
        self._timeout = timeout_s

    async def generate_json(
        self,
        *,
        system: str,
        user: str,
        schema: dict[str, Any] | None,
        temperature: float = 0.2,
        max_tokens: int = 1024,
        images: list[tuple[bytes, str]] | None = None,
        image_labels: list[str] | None = None,
        web_search: bool = False,
    ) -> LLMResult:
        cfg: dict[str, Any] = {
            "temperature": temperature,
            "maxOutputTokens": max_tokens,
            # Short factual answers don't need "thinking" tokens: faster, cheaper.
            "thinkingConfig": {"thinkingBudget": 0},
        }
        if schema is not None:
            cfg |= {"responseMimeType": "application/json", "responseSchema": schema}
        body: dict[str, Any] = {
            # The system instruction is separate from user content: retrieved text
            # never lands in it.
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [
                {"role": "user", "parts": [*_image_parts(images, image_labels), {"text": user}]}
            ],
            "generationConfig": cfg,
        }
        if web_search:
            body["tools"] = [{"google_search": {}}]
        url = f"{self.BASE}/models/{self.model_name}:generateContent"
        t0 = time.perf_counter()
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            try:
                data = await self._post(client, url, body)
            except LLMError as exc:
                if not (web_search and schema is not None and " 400:" in str(exc)):
                    raise
                # A model that can't combine search with a JSON schema: ask for JSON in words.
                cfg = body["generationConfig"]
                cfg.pop("responseSchema"), cfg.pop("responseMimeType")
                body["systemInstruction"] = {
                    "parts": [
                        {
                            "text": f"{system}\n\nAnswer with JSON only, no other text, "
                            f"matching this schema: {json.dumps(schema)}"
                        }
                    ]
                }
                data = await self._post(client, url, body)
        latency = int((time.perf_counter() - t0) * 1000)
        try:
            cand = data["candidates"][0]
            text = "".join(p.get("text", "") for p in cand["content"]["parts"])
            if schema is None:
                if not text.strip():
                    raise KeyError("text")
                parsed: dict[str, Any] = {"text": text}
            else:
                parsed = parse_json(text)
        except (KeyError, IndexError, json.JSONDecodeError) as exc:
            reason = (data.get("candidates") or [{}])[0].get("finishReason", "unknown")
            raise LLMError(
                f"The model returned no usable answer (finish reason: {reason})"
            ) from exc
        usage = data.get("usageMetadata", {})
        result = LLMResult(
            data=parsed,
            model=self.model_name,
            tokens_in=int(usage.get("promptTokenCount", 0)),
            tokens_out=int(usage.get("candidatesTokenCount", 0)),
            latency_ms=latency,
            web_sources=[
                {"url": str(c["web"].get("uri") or ""), "title": str(c["web"].get("title") or "")}
                for c in (cand.get("groundingMetadata") or {}).get("groundingChunks") or []
                if isinstance(c, dict) and isinstance(c.get("web"), dict)
            ],
            web_support=[
                {
                    "text": str((g.get("segment") or {}).get("text") or ""),
                    "sources": [int(i) for i in g.get("groundingChunkIndices") or []],
                }
                for g in (cand.get("groundingMetadata") or {}).get("groundingSupports") or []
                if isinstance(g, dict)
            ],
            web_search_html=str(
                ((cand.get("groundingMetadata") or {}).get("searchEntryPoint") or {}).get(
                    "renderedContent"
                )
                or ""
            ),
        )
        log.info(
            "llm call model=%s tokens_in=%s tokens_out=%s latency_ms=%s",
            result.model,
            result.tokens_in,
            result.tokens_out,
            result.latency_ms,
        )
        return result

    async def _post(
        self, client: httpx.AsyncClient, url: str, body: dict[str, Any]
    ) -> dict[str, Any]:
        return await post_with_retry(client, url, body, self._key)


async def post_with_retry(
    client: httpx.AsyncClient, url: str, body: dict[str, Any], key: str
) -> dict[str, Any]:
    """POST to the Gemini API. Overload (429/503) is usually brief: back off 2s, 4s, 8s."""
    last = RETRIES - 1
    for attempt in range(RETRIES):
        try:
            res = await client.post(url, json=body, headers={"x-goog-api-key": key})
        except httpx.HTTPError as exc:
            if attempt == last:
                raise LLMError(f"LLM request failed: {exc.__class__.__name__}") from exc
        else:
            if res.status_code == 200:
                out: dict[str, Any] = res.json()
                return out
            if res.status_code not in (429, 500, 502, 503, 504) or attempt == last:
                msg = res.json().get("error", {}).get("message", res.text[:200])
                raise LLMError(f"LLM API error {res.status_code}: {msg}")
        await asyncio.sleep(2 ** (attempt + 1))
    raise LLMError("LLM request failed")


def parse_json(text: str) -> dict[str, Any]:
    """The model's JSON answer, also when it comes wrapped in ```json fences or prose."""
    t = text.strip()
    try:
        out = json.loads(t)
    except json.JSONDecodeError:
        start, end = t.find("{"), t.rfind("}")
        if start < 0 or end <= start:
            raise
        out = json.loads(t[start : end + 1])
    if not isinstance(out, dict):
        raise json.JSONDecodeError("not an object", t, 0)
    return out


def _image_parts(
    images: list[tuple[bytes, str]] | None, labels: list[str] | None = None
) -> list[dict[str, Any]]:
    """Images as inline_data parts (the same way the image model gets a reference), each
    after its label when there are labels."""
    images = images or []
    if labels is not None and len(labels) != len(images):
        raise ValueError(f"{len(labels)} labels for {len(images)} images")
    parts: list[dict[str, Any]] = []
    for i, (data, mime) in enumerate(images):
        if labels:
            parts.append({"text": f"{labels[i]}:"})
        parts.append({"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode()}})
    return parts


class FakeLLM:
    """Deterministic stand-in for tests: records prompts, returns a fixed payload."""

    def __init__(self, data: dict[str, Any] | None = None, error: str | None = None) -> None:
        self.model_name = "fake-llm"
        self.data = data or {"found": True, "answer": "Fake answer [S1].", "sources": [1]}
        self.error = error
        self.calls: list[dict[str, Any]] = []

    async def generate_json(
        self,
        *,
        system: str,
        user: str,
        schema: dict[str, Any] | None,
        temperature: float = 0.2,
        max_tokens: int = 1024,
        images: list[tuple[bytes, str]] | None = None,
        image_labels: list[str] | None = None,
        web_search: bool = False,
    ) -> LLMResult:
        self.calls.append(
            {
                "system": system,
                "user": user,
                "schema": schema,
                "images": len(images or []),
                "image_labels": image_labels,
                "web_search": web_search,
            }
        )
        if self.error:
            raise LLMError(self.error)
        return LLMResult(
            data=self.data, model=self.model_name, tokens_in=0, tokens_out=0, latency_ms=0
        )


_override: LLM | None = None


def set_llm(llm: LLM | None) -> None:
    global _override
    _override = llm


@lru_cache
def _default_llm() -> LLM:
    s = get_settings()
    if s.llm_provider == "fake":
        return FakeLLM()
    if not s.gemini_api_key:
        raise LLMError("No LLM is configured: set GEMINI_API_KEY in .env")
    return GeminiLLM(s.gemini_api_key, s.gemini_model, s.llm_timeout_s)


def get_llm() -> LLM:
    return _override or _default_llm()
