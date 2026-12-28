"""GeminiLLM against a mocked HTTP transport: request shape, parsing, retries, errors."""

import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from app.ai.llm import provider
from app.ai.llm.provider import GeminiLLM, LLMError

SCHEMA = {"type": "OBJECT", "properties": {"answer": {"type": "STRING"}}}


def gemini_reply(payload: dict[str, Any], finish: str = "STOP") -> dict[str, Any]:
    return {
        "candidates": [
            {"content": {"parts": [{"text": json.dumps(payload)}]}, "finishReason": finish}
        ],
        "usageMetadata": {"promptTokenCount": 120, "candidatesTokenCount": 15},
    }


@pytest.fixture
def mock_http(monkeypatch: pytest.MonkeyPatch) -> Callable[..., list[httpx.Request]]:
    """Route GeminiLLM's httpx client through a handler; returns the captured requests."""

    def install(handler: Callable[[httpx.Request], httpx.Response]) -> list[httpx.Request]:
        seen: list[httpx.Request] = []

        def record(req: httpx.Request) -> httpx.Response:
            seen.append(req)
            return handler(req)

        real = httpx.AsyncClient

        def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
            return real(*args, transport=httpx.MockTransport(record), **kwargs)

        monkeypatch.setattr(provider.httpx, "AsyncClient", client)

        async def no_sleep(_s: float) -> None:
            return None

        monkeypatch.setattr(provider.asyncio, "sleep", no_sleep)
        return seen

    return install


async def test_request_shape_and_parsing(mock_http: Callable[..., list[httpx.Request]]) -> None:
    seen = mock_http(lambda _r: httpx.Response(200, json=gemini_reply({"answer": "25 candles"})))
    llm = GeminiLLM("test-key", "gemini-3.8-flash", timeout_s=5)
    out = await llm.generate_json(system="RULES", user="CONTEXT + Q", schema=SCHEMA)

    assert out.data == {"answer": "25 candles"}
    assert (out.tokens_in, out.tokens_out, out.model) == (120, 15, "gemini-3.8-flash")
    [req] = seen
    assert req.url.path.endswith("/models/gemini-3.8-flash:generateContent")
    assert req.headers["x-goog-api-key"] == "test-key"
    assert "key=" not in str(req.url)  # the key never goes in the URL
    body = json.loads(req.content)
    assert body["systemInstruction"]["parts"][0]["text"] == "RULES"
    assert body["contents"][0]["parts"][0]["text"] == "CONTEXT + Q"
    cfg = body["generationConfig"]
    assert cfg["responseMimeType"] == "application/json"
    assert cfg["responseSchema"] == SCHEMA
    assert cfg["thinkingConfig"] == {"thinkingBudget": 0}


async def test_each_image_follows_its_label(mock_http: Callable[..., list[httpx.Request]]) -> None:
    seen = mock_http(lambda _r: httpx.Response(200, json=gemini_reply({"answer": "ok"})))
    llm = GeminiLLM("k", "m", 5)
    images = [(b"one", "image/jpeg"), (b"two", "image/png")]
    ask: dict[str, Any] = {"system": "s", "user": "Q", "schema": SCHEMA, "images": images}
    await llm.generate_json(**ask, image_labels=["Photo 1", "Photo 2"])
    await llm.generate_json(**ask)

    def shape(req: httpx.Request) -> list[str]:
        parts = json.loads(req.content)["contents"][0]["parts"]
        return [p.get("text") or p["inline_data"]["mime_type"] for p in parts]

    assert shape(seen[0]) == ["Photo 1:", "image/jpeg", "Photo 2:", "image/png", "Q"]
    assert shape(seen[1]) == ["image/jpeg", "image/png", "Q"]
    with pytest.raises(ValueError, match="1 labels for 2 images"):
        await llm.generate_json(**ask, image_labels=["Photo 1"])


async def test_retries_rate_limits_then_succeeds(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    replies = iter(
        [
            httpx.Response(429, json={"error": {"message": "slow down"}}),
            httpx.Response(200, json=gemini_reply({"answer": "ok"})),
        ]
    )
    seen = mock_http(lambda _r: next(replies))
    out = await GeminiLLM("k", "m", 5).generate_json(system="s", user="u", schema=SCHEMA)
    assert out.data == {"answer": "ok"} and len(seen) == 2


async def test_client_errors_are_not_retried(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    seen = mock_http(
        lambda _r: httpx.Response(400, json={"error": {"message": "API key not valid"}})
    )
    with pytest.raises(LLMError, match="400: API key not valid"):
        await GeminiLLM("k", "m", 5).generate_json(system="s", user="u", schema=SCHEMA)
    assert len(seen) == 1


async def test_gives_up_after_four_server_errors(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    seen = mock_http(lambda _r: httpx.Response(503, json={"error": {"message": "overloaded"}}))
    with pytest.raises(LLMError, match="503: overloaded"):
        await GeminiLLM("k", "m", 5).generate_json(system="s", user="u", schema=SCHEMA)
    assert len(seen) == 4


async def test_blocked_or_empty_output_is_a_clear_error(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    mock_http(lambda _r: httpx.Response(200, json={"candidates": [{"finishReason": "SAFETY"}]}))
    with pytest.raises(LLMError, match="finish reason: SAFETY"):
        await GeminiLLM("k", "m", 5).generate_json(system="s", user="u", schema=SCHEMA)


async def test_network_failure_becomes_llm_error(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    def boom(_r: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline")

    mock_http(boom)
    with pytest.raises(LLMError, match="ConnectError"):
        await GeminiLLM("k", "m", 5).generate_json(system="s", user="u", schema=SCHEMA)


def test_missing_key_is_reported(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.config import get_settings

    provider._default_llm.cache_clear()
    monkeypatch.setattr(get_settings(), "llm_provider", "gemini")
    monkeypatch.setattr(get_settings(), "gemini_api_key", "")
    provider.set_llm(None)
    with pytest.raises(LLMError, match="set GEMINI_API_KEY"):
        provider.get_llm()
    provider._default_llm.cache_clear()
