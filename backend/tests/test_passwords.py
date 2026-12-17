"""Forgot password (emailed reset link) and changing your password while signed in."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse

import jwt
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.audit import AuditLog
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.core.email import MemoryMailer, get_mailer
from app.core.security import password_fingerprint
from app.modules.auth.models import User
from tests.conftest import Account

API = "/api/v1"
NEW = "Better-Pass-42"


def outbox() -> list[Any]:
    mailer = get_mailer()
    assert isinstance(mailer, MemoryMailer)
    return mailer.outbox


async def ask_reset(client: AsyncClient, email: str) -> str:
    """Request a reset for an existing account; return the token from the email."""
    before = len(outbox())
    res = await client.post(f"{API}/auth/password-reset/request", json={"email": email})
    assert res.status_code == 204, res.text
    mail = outbox()[before]
    [link] = [w for w in mail.text.split() if "/reset-password?token=" in w]
    assert link.startswith("http://localhost:5173/reset-password?token=")
    return parse_qs(urlparse(link).query)["token"][0]


async def login(client: AsyncClient, email: str, password: str) -> int:
    res = await client.post(f"{API}/auth/login", json={"email": email, "password": password})
    return res.status_code


async def confirm(client: AsyncClient, token: str, password: str = NEW) -> Any:
    return await client.post(
        f"{API}/auth/password-reset/confirm", json={"token": token, "password": password}
    )


# ---------- forgot password ----------
async def test_unknown_email_gets_the_same_answer_and_no_email(
    client: AsyncClient, alice: Account
) -> None:
    res = await client.post(
        f"{API}/auth/password-reset/request", json={"email": "nobody@example.com"}
    )
    assert res.status_code == 204 and res.content == b""
    assert outbox() == []


async def test_reset_link_sets_a_new_password_and_signs_out_everywhere(
    client: AsyncClient, alice: Account
) -> None:
    token = await ask_reset(client, "ALICE@example.com")  # email is case-insensitive
    [mail] = outbox()
    assert mail.to == "alice@example.com"
    assert mail.html and "Choose a new password" in mail.html

    res = await confirm(client, token)
    assert res.status_code == 204, res.text
    assert await login(client, "alice@example.com", NEW) == 200
    assert await login(client, "alice@example.com", "Password123!") == 401
    # Sessions from before the reset are revoked.
    res = await client.post(f"{API}/auth/refresh", json={"refresh_token": alice.refresh})
    assert res.status_code == 401

    async with get_sessionmaker()() as s:
        rows = (await s.scalars(select(AuditLog).where(AuditLog.action == "password_reset"))).all()
    assert [str(r.actor_id) for r in rows] == [alice.user_id]


async def test_a_reset_link_works_once(client: AsyncClient, alice: Account) -> None:
    token = await ask_reset(client, "alice@example.com")
    assert (await confirm(client, token)).status_code == 204
    res = await confirm(client, token, "Another-Pass-77")
    assert res.status_code == 400
    err = res.json()["error"]
    assert err["code"] == "invalid_reset_token"
    assert err["message"] == "This reset link has expired or was already used. Ask for a new one."
    assert await login(client, "alice@example.com", NEW) == 200


async def test_bad_expired_and_wrong_kind_tokens_are_refused(
    client: AsyncClient, alice: Account
) -> None:
    s = get_settings()
    async with get_sessionmaker()() as session:
        user = await session.get(User, uuid.UUID(alice.user_id))
        assert user is not None
        fp = password_fingerprint(user.password_hash)
    now = datetime.now(UTC)
    claims = {"sub": alice.user_id, "type": "pwreset", "purpose": "pwreset", "fp": fp}
    expired = jwt.encode(
        {**claims, "iat": now - timedelta(hours=2), "exp": now - timedelta(hours=1)},
        s.jwt_secret,
        algorithm=s.jwt_algorithm,
    )
    forged = jwt.encode(
        {**claims, "exp": now + timedelta(hours=1)}, "some-other-secret-32-bytes-long-xx"
    )
    for token in ("not-a-real-token", expired, forged, alice.access):
        res = await confirm(client, token)
        assert res.status_code == 400, token
        assert res.json()["error"]["code"] == "invalid_reset_token"
    assert await login(client, "alice@example.com", "Password123!") == 200


async def test_reset_needs_a_strong_password(client: AsyncClient, alice: Account) -> None:
    token = await ask_reset(client, "alice@example.com")
    res = await confirm(client, token, "weakpassword")
    assert res.status_code == 422
    [detail] = res.json()["error"]["details"]
    assert detail["loc"] == ["body", "password"]
    assert "a capital letter" in detail["msg"]
    # The link still works for a good password.
    assert (await confirm(client, token)).status_code == 204


async def test_reset_requests_are_rate_limited(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.core import ratelimit

    monkeypatch.setattr(ratelimit, "_now", lambda: 1_800_000_000.0)  # one window
    codes = [
        (
            await client.post(f"{API}/auth/password-reset/request", json={"email": "x@example.com"})
        ).status_code
        for _ in range(get_settings().auth_rate_limit_per_min + 1)
    ]
    assert codes[-1] == 429 and set(codes[:-1]) == {204}


# ---------- change password (signed in) ----------
async def test_change_password(client: AsyncClient, alice: Account) -> None:
    url = f"{API}/me/password"
    auth = {"Authorization": f"Bearer {alice.access}"}
    res = await client.post(
        url, json={"current_password": "Wrong-Pass-1", "new_password": NEW}, headers=auth
    )
    assert res.status_code == 400
    err = res.json()["error"]
    assert err["code"] == "wrong_password" and err["details"] == {"field": "current_password"}

    res = await client.post(
        url, json={"current_password": "Password123!", "new_password": "short"}, headers=auth
    )
    assert res.status_code == 422
    assert res.json()["error"]["details"][0]["loc"] == ["body", "new_password"]

    res = await client.post(
        url, json={"current_password": "Password123!", "new_password": NEW}, headers=auth
    )
    assert res.status_code == 204
    assert await login(client, "alice@example.com", NEW) == 200
    assert await login(client, "alice@example.com", "Password123!") == 401


async def test_change_password_needs_sign_in(client: AsyncClient) -> None:
    res = await client.post(
        f"{API}/me/password", json={"current_password": "Password123!", "new_password": NEW}
    )
    assert res.status_code == 401
