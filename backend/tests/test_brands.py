import uuid

from httpx import AsyncClient
from sqlalchemy import select

from app.core.audit import AuditLog
from app.core.db import get_sessionmaker
from app.modules.workspaces.models import Role, WorkspaceMember
from tests.conftest import Account

API = "/api/v1"


async def add_member(account: Account, other: Account, role: Role) -> None:
    """Add `other` to `account`'s workspace with a role (no invite UI yet)."""
    async with get_sessionmaker()() as s:
        s.add(
            WorkspaceMember(
                workspace_id=uuid.UUID(account.workspace_id),
                user_id=uuid.UUID(other.user_id),
                role=role,
            )
        )
        await s.commit()


def as_member(guest: Account, host: Account) -> dict[str, str]:
    return {"Authorization": f"Bearer {guest.access}", "X-Workspace-ID": host.workspace_id}


# ---------- tenancy (the exit-checklist test) ----------
async def test_user_b_gets_404_on_user_a_brand(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    url = f"{API}/brands/{alice.brand_id}"
    assert (await client.get(url, headers=bob.headers)).status_code == 404
    assert (await client.put(url, json={"name": "pwned"}, headers=bob.headers)).status_code == 404
    assert (await client.get(f"{url}/guidelines", headers=bob.headers)).status_code == 404
    # And A's brand is untouched.
    assert (await client.get(url, headers=alice.headers)).json()["name"] == "Alice Studio"


async def test_foreign_workspace_header_is_404(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    headers = {"Authorization": f"Bearer {bob.access}", "X-Workspace-ID": alice.workspace_id}
    res = await client.get(f"{API}/brands", headers=headers)
    assert res.status_code == 404
    bad = {"Authorization": f"Bearer {bob.access}", "X-Workspace-ID": "not-a-uuid"}
    assert (await client.get(f"{API}/brands", headers=bad)).status_code == 404


async def test_brand_lists_only_show_own_workspace(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    ids = {
        b["id"] for b in (await client.get(f"{API}/brands", headers=bob.headers)).json()["items"]
    }
    assert ids == {bob.brand_id}


# ---------- CRUD ----------
async def test_create_update_and_refresh_persists(client: AsyncClient, alice: Account) -> None:
    created = await client.post(
        f"{API}/brands",
        json={"name": "  Second Brand ", "primary_platform": "instagram", "website": ""},
        headers=alice.headers,
    )
    assert created.status_code == 201
    brand = created.json()
    assert brand["name"] == "Second Brand"
    assert brand["website"] is None

    upd = await client.put(
        f"{API}/brands/{brand['id']}",
        json={"description": "Now with a description", "website": "https://example.com"},
        headers=alice.headers,
    )
    assert upd.status_code == 200
    again = (await client.get(f"{API}/brands/{brand['id']}", headers=alice.headers)).json()
    assert again["description"] == "Now with a description"
    assert again["website"].startswith("https://example.com")
    assert again["primary_platform"] == "instagram"  # untouched by partial update
    # CreatorFlow is for Instagram only.
    other = await client.post(
        f"{API}/brands",
        json={"name": "Elsewhere", "primary_platform": "linkedin"},
        headers=alice.headers,
    )
    assert other.status_code == 422


async def test_validation_errors_use_the_error_shape(client: AsyncClient, alice: Account) -> None:
    res = await client.put(
        f"{API}/brands/{alice.brand_id}", json={"name": "   "}, headers=alice.headers
    )
    assert res.status_code == 422
    err = res.json()["error"]
    assert err["code"] == "validation_error"
    assert set(err) == {"code", "message", "details", "trace_id"}
    bad_platform = await client.put(
        f"{API}/brands/{alice.brand_id}",
        json={"primary_platform": "myspace"},
        headers=alice.headers,
    )
    assert bad_platform.status_code == 422


async def test_pagination_with_cursor(client: AsyncClient, alice: Account) -> None:
    for i in range(4):
        await client.post(f"{API}/brands", json={"name": f"B{i}"}, headers=alice.headers)
    page1 = (await client.get(f"{API}/brands?limit=2", headers=alice.headers)).json()
    assert len(page1["items"]) == 2 and page1["next_cursor"]
    page2 = (
        await client.get(
            f"{API}/brands?limit=2&cursor={page1['next_cursor']}", headers=alice.headers
        )
    ).json()
    page3 = (
        await client.get(
            f"{API}/brands?limit=2&cursor={page2['next_cursor']}", headers=alice.headers
        )
    ).json()
    seen = [b["id"] for b in page1["items"] + page2["items"] + page3["items"]]
    assert len(seen) == len(set(seen)) == 5
    assert page3["next_cursor"] is None
    bad = await client.get(f"{API}/brands?cursor=@@@", headers=alice.headers)
    assert bad.status_code == 422


async def test_soft_delete_hides_brand(client: AsyncClient, alice: Account) -> None:
    res = await client.delete(f"{API}/brands/{alice.brand_id}", headers=alice.headers)
    assert res.status_code == 204
    assert (
        await client.get(f"{API}/brands/{alice.brand_id}", headers=alice.headers)
    ).status_code == 404


# ---------- guidelines versioning ----------
async def test_saving_guidelines_creates_a_new_version(client: AsyncClient, alice: Account) -> None:
    url = f"{API}/brands/{alice.brand_id}/guidelines"
    body = {
        "voice": {"tone": "Friendly", "traits": ["warm"]},
        "audience": {"segments": ["Makers"], "pain_points": []},
        "words_to_use": ["craft", " craft ", "Craft", ""],
        "words_to_avoid": ["guaranteed results"],
        "claims_to_avoid": [],
        "platforms": ["instagram"],
        "cta_style": "Soft",
        "emoji_policy": "none",
        "hashtag_policy": "3-5",
        "notes": "Be kind.",
    }
    v2 = await client.put(url, json=body, headers=alice.headers)
    assert v2.status_code == 200
    assert v2.json()["version"] == 2
    assert v2.json()["words_to_use"] == ["craft"]  # trimmed + de-duplicated
    v3 = await client.put(url, json={**body, "notes": "Changed"}, headers=alice.headers)
    assert v3.json()["version"] == 3
    latest = (await client.get(url, headers=alice.headers)).json()
    assert latest["version"] == 3 and latest["notes"] == "Changed"


# ---------- roles ----------
async def test_roles_control_who_can_change_brands(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await add_member(alice, bob, Role.reviewer)
    headers = as_member(bob, alice)
    url = f"{API}/brands/{alice.brand_id}"
    assert (await client.get(url, headers=headers)).status_code == 200  # can read
    res = await client.put(url, json={"name": "x"}, headers=headers)
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "forbidden"
    assert (await client.delete(url, headers=headers)).status_code == 403


async def test_only_the_owner_changes_the_brand(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    """Brand profile and guidelines are the owner's policy; editors only read them."""
    await add_member(alice, bob, Role.editor)
    headers = as_member(bob, alice)
    url = f"{API}/brands/{alice.brand_id}"
    assert (await client.get(url, headers=headers)).status_code == 200
    assert (await client.get(f"{url}/guidelines", headers=headers)).status_code == 200
    res = await client.put(url, json={"name": "Edited"}, headers=headers)
    assert res.status_code == 403
    assert res.json()["error"]["message"] == "Only the workspace owner can change the brand"
    guidelines = (await client.get(f"{url}/guidelines", headers=alice.headers)).json()
    body = {
        k: guidelines[k]
        for k in (
            "voice",
            "audience",
            "words_to_use",
            "words_to_avoid",
            "claims_to_avoid",
            "platforms",
            "cta_style",
            "emoji_policy",
            "hashtag_policy",
            "notes",
        )
    }
    assert (await client.put(f"{url}/guidelines", json=body, headers=headers)).status_code == 403
    new_brand = {"name": "Side brand"}
    assert (await client.post(f"{API}/brands", json=new_brand, headers=headers)).status_code == 403
    assert (await client.delete(url, headers=headers)).status_code == 403
    # The owner still can.
    assert (
        await client.put(url, json={"name": "Edited"}, headers=alice.headers)
    ).status_code == 200


async def test_members_endpoint(client: AsyncClient, alice: Account, bob: Account) -> None:
    await add_member(alice, bob, Role.reviewer)
    items = (await client.get(f"{API}/workspace/members", headers=alice.headers)).json()["items"]
    assert sorted(m["role"] for m in items) == ["owner", "reviewer"]
    me = (await client.get(f"{API}/me", headers={"Authorization": f"Bearer {bob.access}"})).json()
    assert len(me["workspaces"]) == 2


# ---------- audit ----------
async def test_changes_are_audited(client: AsyncClient, alice: Account) -> None:
    await client.put(
        f"{API}/brands/{alice.brand_id}", json={"name": "Renamed"}, headers=alice.headers
    )
    async with get_sessionmaker()() as s:
        rows = (
            await s.scalars(
                select(AuditLog).where(
                    AuditLog.entity == "brand", AuditLog.entity_id == uuid.UUID(alice.brand_id)
                )
            )
        ).all()
    actions = sorted(r.action for r in rows)
    assert actions == ["create", "update"]
    update = next(r for r in rows if r.action == "update")
    assert update.diff == {"name": {"from": "Alice Studio", "to": "Renamed"}}
    assert str(update.actor_id) == alice.user_id
    assert update.trace_id  # linked to the request id
