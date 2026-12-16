import pytest
from httpx import AsyncClient

from tests.conftest import Account, make_account

API = "/api/v1"


async def test_signup_creates_workspace_and_brand(client: AsyncClient, alice: Account) -> None:
    me = await client.get(f"{API}/me", headers=alice.headers)
    assert me.status_code == 200
    body = me.json()
    assert body["user"]["email"] == "alice@example.com"
    assert [w["role"] for w in body["workspaces"]] == ["owner"]
    assert body["workspaces"][0]["name"] == "Alice Studio"
    g = await client.get(f"{API}/brands/{alice.brand_id}/guidelines", headers=alice.headers)
    assert g.json()["version"] == 1


async def test_signup_rejects_duplicate_email_case_insensitive(
    client: AsyncClient, alice: Account
) -> None:
    res = await client.post(
        f"{API}/auth/signup",
        json={
            "name": "X",
            "email": "ALICE@example.com",
            "password": "Password123!",
            "workspace_name": "W",
        },
    )
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "email_taken"


async def test_signup_validates_input(client: AsyncClient) -> None:
    res = await client.post(
        f"{API}/auth/signup",
        json={"name": "X", "email": "not-an-email", "password": "Zq9#x", "workspace_name": ""},
    )
    assert res.status_code == 422
    err = res.json()["error"]
    assert err["code"] == "validation_error"
    fields = {d["loc"][-1] for d in err["details"]}
    assert {"email", "password", "workspace_name"} <= fields
    # Submitted values (e.g. the password) are never echoed back.
    assert "Zq9#x" not in res.text


async def test_password_is_hashed_with_argon2(client: AsyncClient, alice: Account) -> None:
    from sqlalchemy import select

    from app.core.db import get_sessionmaker
    from app.modules.auth.models import User

    async with get_sessionmaker()() as s:
        user = await s.scalar(select(User).where(User.email == "alice@example.com"))
    assert user is not None
    assert user.password_hash.startswith("$argon2")
    assert "Password123!" not in user.password_hash


async def test_login_success_and_uniform_failure(client: AsyncClient, alice: Account) -> None:
    ok = await client.post(
        f"{API}/auth/login", json={"email": "Alice@Example.com", "password": "Password123!"}
    )
    assert ok.status_code == 200
    assert ok.json()["token_type"] == "bearer"

    wrong_pw = await client.post(
        f"{API}/auth/login", json={"email": "alice@example.com", "password": "nope"}
    )
    unknown = await client.post(
        f"{API}/auth/login", json={"email": "ghost@example.com", "password": "nope"}
    )
    assert wrong_pw.status_code == unknown.status_code == 401
    # Same message either way: no account enumeration.
    assert wrong_pw.json()["error"]["message"] == unknown.json()["error"]["message"]


async def test_protected_routes_need_a_valid_token(client: AsyncClient, db: None) -> None:
    assert (await client.get(f"{API}/me")).status_code == 401
    bad = await client.get(f"{API}/me", headers={"Authorization": "Bearer garbage"})
    assert bad.status_code == 401
    assert bad.json()["error"]["code"] == "unauthorized"


async def test_refresh_rotates_and_detects_reuse(client: AsyncClient, alice: Account) -> None:
    first = await client.post(f"{API}/auth/refresh", json={"refresh_token": alice.refresh})
    assert first.status_code == 200
    new_refresh = first.json()["refresh_token"]
    assert new_refresh != alice.refresh

    # Reusing the rotated token fails and revokes the whole family.
    reuse = await client.post(f"{API}/auth/refresh", json={"refresh_token": alice.refresh})
    assert reuse.status_code == 401
    after = await client.post(f"{API}/auth/refresh", json={"refresh_token": new_refresh})
    assert after.status_code == 401


async def test_logout_revokes_refresh_token(client: AsyncClient, alice: Account) -> None:
    out = await client.post(f"{API}/auth/logout", json={"refresh_token": alice.refresh})
    assert out.status_code == 204
    res = await client.post(f"{API}/auth/refresh", json={"refresh_token": alice.refresh})
    assert res.status_code == 401


async def test_update_profile(client: AsyncClient, alice: Account) -> None:
    res = await client.patch(f"{API}/me", json={"name": "Alice Cooper"}, headers=alice.headers)
    assert res.status_code == 200
    assert res.json()["name"] == "Alice Cooper"
    blank = await client.patch(f"{API}/me", json={"name": ""}, headers=alice.headers)
    assert blank.status_code == 422


async def test_auth_routes_are_rate_limited(
    client: AsyncClient, db: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Fixed-window limiter: pin the clock so the 11 calls can't straddle a minute boundary.
    from app.core import ratelimit

    monkeypatch.setattr(ratelimit, "_now", lambda: 1_800_000_000.0)
    codes = [
        (
            await client.post(
                f"{API}/auth/login", json={"email": "x@example.com", "password": "nope"}
            )
        ).status_code
        for _ in range(11)
    ]
    assert codes[:10] == [401] * 10
    assert codes[10] == 429


async def test_refresh_allows_more_calls_than_login(
    client: AsyncClient, db: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Page reloads and extra tabs each spend a refresh: 10 a minute signed people out.
    from app.core import ratelimit

    monkeypatch.setattr(ratelimit, "_now", lambda: 1_800_000_000.0)
    limit = 10 * ratelimit.REFRESH_LIMIT_FACTOR
    codes = [
        (await client.post(f"{API}/auth/refresh", json={"refresh_token": "nope"})).status_code
        for _ in range(limit + 1)
    ]
    assert codes[:limit] == [401] * limit
    assert codes[limit] == 429


async def test_two_accounts_get_separate_workspaces(client: AsyncClient, db: None) -> None:
    a = await make_account(client, "one@example.com", "One")
    b = await make_account(client, "two@example.com", "Two")
    assert a.workspace_id != b.workspace_id


@pytest.mark.parametrize(
    ("password", "missing"),
    [
        ("Ab1!xyz", "at least 8 characters"),
        ("password123!", "a capital letter"),
        ("PASSWORD123!", "a small letter"),
        ("Password!!!", "a number"),
        ("Password123", "a special character"),
    ],
)
async def test_signup_needs_a_strong_password(
    client: AsyncClient, password: str, missing: str
) -> None:
    res = await client.post(
        f"{API}/auth/signup",
        json={"name": "X", "email": "x@example.com", "password": password, "workspace_name": "W"},
    )
    assert res.status_code == 422
    [detail] = res.json()["error"]["details"]
    assert detail["loc"][-1] == "password"
    assert missing in detail["msg"]
    assert password not in res.text


def test_password_rules() -> None:
    from app.modules.auth.schemas import password_problems

    assert password_problems("Crafty#2026") == []
    assert len(password_problems("")) == 5
