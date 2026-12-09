"""Team invitations, invite-aware signup, member role changes and removal."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy import update

from app.core.db import get_sessionmaker
from app.core.email import MemoryMailer, get_mailer, set_mailer
from app.modules.workspaces.models import Role, WorkspaceInvitation
from tests.conftest import Account, make_account
from tests.test_brands import add_member, as_member

API = "/api/v1"


def outbox() -> list[Any]:
    mailer = get_mailer()
    assert isinstance(mailer, MemoryMailer)
    return mailer.outbox


async def invite(
    client: AsyncClient, owner: Account, email: str, role: str = "editor"
) -> dict[str, Any]:
    res = await client.post(
        f"{API}/workspace/invitations", json={"email": email, "role": role}, headers=owner.headers
    )
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def token_of(issued: dict[str, Any]) -> str:
    return str(issued["invite_url"]).rsplit("/", 1)[1]


def bearer(account: Account) -> dict[str, str]:
    return {"Authorization": f"Bearer {account.access}"}


async def test_owner_invites_by_email_and_the_link_is_emailed(
    client: AsyncClient, alice: Account
) -> None:
    issued = await invite(client, alice, "New.Editor@Example.com", "editor")
    assert issued["email_sent"] is True
    assert issued["invitation"]["email"] == "new.editor@example.com"
    assert issued["invitation"]["status"] == "pending"
    assert issued["invite_url"].startswith("http://localhost:5173/invite/")
    [mail] = outbox()
    assert mail.to == "new.editor@example.com"
    assert "Alice Studio" in mail.subject
    assert issued["invite_url"] in mail.text
    assert mail.html and "Accept invitation" in mail.html

    items = (await client.get(f"{API}/workspace/invitations", headers=alice.headers)).json()
    assert [i["email"] for i in items["items"]] == ["new.editor@example.com"]


async def test_email_failure_still_returns_a_copyable_link(
    client: AsyncClient, alice: Account
) -> None:
    set_mailer(MemoryMailer(fail=True))
    issued = await invite(client, alice, "x@example.com")
    assert issued["email_sent"] is False and issued["invite_url"]
    assert issued["invitation"]["email_sent_at"] is None


async def test_new_person_signs_up_with_the_invite_and_joins(
    client: AsyncClient, alice: Account
) -> None:
    token = token_of(await invite(client, alice, "rev@example.com", "reviewer"))
    preview = (await client.get(f"{API}/invitations/{token}")).json()
    assert preview["workspace_name"] == "Alice Studio"
    assert preview["role"] == "reviewer" and preview["account_exists"] is False
    assert preview["invited_by_name"] == "Test User" and preview["status"] == "pending"

    res = await client.post(
        f"{API}/auth/signup",
        json={
            "name": "Rita",
            "email": "rev@example.com",
            "password": "Password123!",
            "invite_token": token,
        },
    )
    assert res.status_code == 201, res.text
    auth = {"Authorization": f"Bearer {res.json()['access_token']}"}
    me = (await client.get(f"{API}/me", headers=auth)).json()
    # Joined alice's workspace only; no workspace of their own was created.
    assert [(w["name"], w["role"]) for w in me["workspaces"]] == [("Alice Studio", "reviewer")]
    # The link is single-use and the invite leaves the owner's open list.
    assert (await client.get(f"{API}/invitations/{token}")).json()["status"] == "accepted"
    open_items = (await client.get(f"{API}/workspace/invitations", headers=alice.headers)).json()
    assert open_items["items"] == []


async def test_signup_with_invite_for_another_email_is_refused(
    client: AsyncClient, alice: Account
) -> None:
    token = token_of(await invite(client, alice, "invited@example.com"))
    res = await client.post(
        f"{API}/auth/signup",
        json={
            "name": "M",
            "email": "other@example.com",
            "password": "Password123!",
            "invite_token": token,
        },
    )
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "invitation_email_mismatch"
    # No account was left behind.
    login = await client.post(
        f"{API}/auth/login", json={"email": "other@example.com", "password": "Password123!"}
    )
    assert login.status_code == 401


async def test_signup_needs_a_workspace_name_or_an_invite(client: AsyncClient) -> None:
    res = await client.post(
        f"{API}/auth/signup",
        json={"name": "N", "email": "n@example.com", "password": "Password123!"},
    )
    assert res.status_code == 422


async def test_existing_user_accepts_after_logging_in(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    token = token_of(await invite(client, alice, "bob@example.com", "editor"))
    assert (await client.get(f"{API}/invitations/{token}")).json()["account_exists"] is True
    res = await client.post(f"{API}/invitations/{token}/accept", headers=bearer(bob))
    assert res.status_code == 200
    assert res.json()["name"] == "Alice Studio" and res.json()["role"] == "editor"
    again = await client.post(f"{API}/invitations/{token}/accept", headers=bearer(bob))
    assert again.status_code == 410
    assert again.json()["error"]["code"] == "invitation_accepted"
    # Already a member now: inviting again is a conflict.
    res = await client.post(
        f"{API}/workspace/invitations",
        json={"email": "bob@example.com", "role": "reviewer"},
        headers=alice.headers,
    )
    assert res.status_code == 409 and res.json()["error"]["code"] == "already_member"


async def test_accept_requires_the_invited_email(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    token = token_of(await invite(client, alice, "someone@example.com"))
    res = await client.post(f"{API}/invitations/{token}/accept", headers=bearer(bob))
    assert res.status_code == 403
    assert (await client.post(f"{API}/invitations/{token}/accept")).status_code == 401
    assert (await client.get(f"{API}/invitations/not-a-real-token-xyz")).status_code == 404


async def test_expired_revoked_and_resent_links(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    issued = await invite(client, alice, "bob@example.com")
    inv_id, old = issued["invitation"]["id"], token_of(issued)
    async with get_sessionmaker()() as s:
        await s.execute(
            update(WorkspaceInvitation)
            .where(WorkspaceInvitation.id == uuid.UUID(inv_id))
            .values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
        )
        await s.commit()
    res = await client.post(f"{API}/invitations/{old}/accept", headers=bearer(bob))
    assert res.status_code == 410 and res.json()["error"]["code"] == "invitation_expired"
    listed = (await client.get(f"{API}/workspace/invitations", headers=alice.headers)).json()
    assert listed["items"][0]["status"] == "expired"

    resent = (
        await client.post(f"{API}/workspace/invitations/{inv_id}/resend", headers=alice.headers)
    ).json()
    new = token_of(resent)
    assert new != old and resent["invitation"]["status"] == "pending"
    assert (await client.get(f"{API}/invitations/{old}")).status_code == 404  # old link is dead
    assert len(outbox()) == 2

    res = await client.delete(f"{API}/workspace/invitations/{inv_id}", headers=alice.headers)
    assert res.status_code == 204
    res = await client.post(f"{API}/invitations/{new}/accept", headers=bearer(bob))
    assert res.json()["error"]["code"] == "invitation_revoked"
    res = await client.post(f"{API}/workspace/invitations/{inv_id}/resend", headers=alice.headers)
    assert res.status_code == 409


async def test_reinviting_the_same_email_replaces_the_open_invite(
    client: AsyncClient, alice: Account
) -> None:
    first = await invite(client, alice, "x@example.com", "editor")
    second = await invite(client, alice, "x@example.com", "reviewer")
    assert first["invitation"]["id"] == second["invitation"]["id"]
    assert second["invitation"]["role"] == "reviewer"
    assert (await client.get(f"{API}/invitations/{token_of(first)}")).status_code == 404


async def test_only_owners_manage_invites_and_roles(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.editor)
    h = as_member(bob, alice)
    body = {"email": "z@example.com", "role": "editor"}
    res = await client.post(f"{API}/workspace/invitations", json=body, headers=h)
    assert res.status_code == 403
    assert (await client.get(f"{API}/workspace/invitations", headers=h)).status_code == 403
    res = await client.patch(
        f"{API}/workspace/members/{alice.user_id}", json={"role": "editor"}, headers=h
    )
    assert res.status_code == 403
    # Owners can't invite another owner, nor a viewer (that role no longer exists).
    for role in ("owner", "viewer"):
        res = await client.post(
            f"{API}/workspace/invitations",
            json={"email": "z@example.com", "role": role},
            headers=alice.headers,
        )
        assert res.status_code == 422


async def test_owner_changes_roles_and_removes_members(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.editor)
    url = f"{API}/workspace/members/{bob.user_id}"
    res = await client.patch(url, json={"role": "reviewer"}, headers=alice.headers)
    assert res.status_code == 200 and res.json()["role"] == "reviewer"

    # The last owner can't be demoted or removed.
    own = f"{API}/workspace/members/{alice.user_id}"
    res = await client.patch(own, json={"role": "editor"}, headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "last_owner"
    assert (await client.delete(own, headers=alice.headers)).status_code == 409

    # A non-owner can't remove others, but can leave.
    carol = await make_account(client, "carol@example.com", "Carol Co")
    await add_member(alice, carol, Role.reviewer)
    carol_url = f"{API}/workspace/members/{carol.user_id}"
    assert (await client.delete(carol_url, headers=as_member(bob, alice))).status_code == 403
    assert (await client.delete(url, headers=as_member(bob, alice))).status_code == 204
    assert (await client.get(f"{API}/brands", headers=as_member(bob, alice))).status_code == 404

    assert (await client.delete(carol_url, headers=alice.headers)).status_code == 204
    items = (await client.get(f"{API}/workspace/members", headers=alice.headers)).json()["items"]
    assert [m["role"] for m in items] == ["owner"]


async def test_invites_stay_in_their_workspace(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    issued = await invite(client, alice, "q@example.com")
    inv_id = issued["invitation"]["id"]
    res = await client.delete(f"{API}/workspace/invitations/{inv_id}", headers=bob.headers)
    assert res.status_code == 404
    listed = (await client.get(f"{API}/workspace/invitations", headers=bob.headers)).json()
    assert listed["items"] == []
