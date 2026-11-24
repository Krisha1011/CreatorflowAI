from httpx import ASGITransport, AsyncClient

from app.main import create_app


async def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test")


async def test_health_ok() -> None:
    async with await _client() as client:
        res = await client.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["app"] == "CreatorFlow AI"
    assert res.headers["X-Request-ID"]


async def test_request_id_is_echoed() -> None:
    async with await _client() as client:
        res = await client.get("/api/v1/health", headers={"X-Request-ID": "abc123"})
    assert res.headers["X-Request-ID"] == "abc123"


async def test_unknown_route_uses_error_shape() -> None:
    async with await _client() as client:
        res = await client.get("/api/v1/nope", headers={"X-Request-ID": "trace-1"})
    assert res.status_code == 404
    err = res.json()["error"]
    assert err["code"] == "not_found"
    assert set(err) == {"code", "message", "details", "trace_id"}
