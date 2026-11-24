"""Embedding providers behind one interface (ADR 0004).

Gemini `gemini-embedding-001` at 768 dims (Matryoshka-truncated, then L2-normalised),
with document/query task types. A deterministic hashing embedder keeps tests and
offline dev working without network or keys.
"""

import asyncio
import hashlib
import math
import re
from functools import lru_cache
from typing import Any, Literal, Protocol

import httpx

from app.core.config import get_settings

TaskType = Literal["document", "query"]


class EmbeddingError(RuntimeError):
    pass


class Embedder(Protocol):
    model_name: str
    dim: int

    async def embed(self, texts: list[str], task: TaskType) -> list[list[float]]: ...


def _normalise(v: list[float]) -> list[float]:
    norm = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / norm for x in v]


class GeminiEmbedder:
    BASE = "https://generativelanguage.googleapis.com/v1beta"
    BATCH = 100  # API limit per batchEmbedContents call

    def __init__(self, api_key: str, model: str, dim: int) -> None:
        self._key = api_key
        self.model_name = model
        self.dim = dim

    async def embed(self, texts: list[str], task: TaskType) -> list[list[float]]:
        task_type = "RETRIEVAL_DOCUMENT" if task == "document" else "RETRIEVAL_QUERY"
        out: list[list[float]] = []
        async with httpx.AsyncClient(timeout=60) as client:
            for i in range(0, len(texts), self.BATCH):
                batch = texts[i : i + self.BATCH]
                body: dict[str, Any] = {
                    "requests": [
                        {
                            "model": f"models/{self.model_name}",
                            "content": {"parts": [{"text": t}]},
                            "taskType": task_type,
                            "outputDimensionality": self.dim,
                        }
                        for t in batch
                    ]
                }
                data = await self._post(client, body)
                out.extend(_normalise(e["values"]) for e in data["embeddings"])
        return out

    async def _post(
        self, client: httpx.AsyncClient, body: dict[str, Any]
    ) -> dict[str, list[dict[str, list[float]]]]:
        url = f"{self.BASE}/models/{self.model_name}:batchEmbedContents"
        # Retry with exponential backoff on rate limits and server errors.
        for attempt in range(4):
            try:
                res = await client.post(url, json=body, headers={"x-goog-api-key": self._key})
            except httpx.HTTPError as exc:
                if attempt == 3:
                    raise EmbeddingError(f"Embedding request failed: {exc}") from exc
            else:
                if res.status_code == 200:
                    result: dict[str, Any] = res.json()
                    return result
                if res.status_code not in (429, 500, 502, 503, 504) or attempt == 3:
                    # Never include the key; the API's message is enough.
                    msg = res.json().get("error", {}).get("message", res.text[:200])
                    raise EmbeddingError(f"Embedding API error {res.status_code}: {msg}")
            await asyncio.sleep(2**attempt)
        raise EmbeddingError("Embedding request failed")


_WORD = re.compile(r"[a-z0-9]+")


class HashEmbedder:
    """Deterministic bag-of-words hashing embedder. Not semantic; for tests/offline only."""

    def __init__(self, dim: int) -> None:
        self.model_name = f"fake-hash-{dim}"
        self.dim = dim

    async def embed(self, texts: list[str], task: TaskType) -> list[list[float]]:
        return [self._one(t) for t in texts]

    def _one(self, text: str) -> list[float]:
        v = [0.0] * self.dim
        for w in _WORD.findall(text.lower()):
            h = int.from_bytes(hashlib.blake2b(w.encode(), digest_size=8).digest(), "big")
            v[h % self.dim] += 1.0 if (h >> 32) & 1 else -1.0
        return _normalise(v)


_override: Embedder | None = None


def set_embedder(embedder: Embedder | None) -> None:
    global _override
    _override = embedder


@lru_cache
def _default_embedder() -> Embedder:
    s = get_settings()
    use_gemini = s.embedding_provider == "gemini" or (
        s.embedding_provider == "auto" and bool(s.gemini_api_key)
    )
    if use_gemini:
        if not s.gemini_api_key:
            raise EmbeddingError("EMBEDDING_PROVIDER=gemini but GEMINI_API_KEY is not set")
        return GeminiEmbedder(s.gemini_api_key, s.embedding_model, s.embedding_dim)
    return HashEmbedder(s.embedding_dim)


def get_embedder() -> Embedder:
    return _override or _default_embedder()
