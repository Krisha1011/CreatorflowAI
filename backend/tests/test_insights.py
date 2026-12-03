"""Overview, AI Analytics and Settings → Usage show real numbers from the workspace."""

import calendar
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient

from app.modules.insights.service import change_pct
from app.modules.publishing.service import publish_due
from tests.conftest import Account
from tests.test_content import GOOD, SeqLLM, generate
from tests.test_publishing import approved_post, make_due, slot

API = "/api/v1"


async def get(client: AsyncClient, acct: Account, path: str) -> Any:
    res = await client.get(f"{API}{path}", headers=acct.headers)
    assert res.status_code == 200, res.text
    return res.json()


async def published_post(client: AsyncClient, acct: Account) -> dict[str, Any]:
    item = await approved_post(client, acct)
    await slot(client, acct, item["id"], datetime.now(UTC) + timedelta(hours=1))
    await client.post(f"{API}/content/{item['id']}/schedule", headers=acct.headers)
    await make_due(item["id"])
    assert await publish_due() == {"published": 1, "failed": 0}
    return item


def test_change_pct() -> None:
    assert change_pct(6, 4) == 50.0
    assert change_pct(2, 4) == -50.0
    assert change_pct(3, 0) is None  # nothing to compare against


async def test_an_empty_workspace_shows_zeros_not_samples(
    client: AsyncClient, alice: Account
) -> None:
    d = await get(client, alice, "/dashboard/summary")
    assert (d["content_created"], d["published"], d["scheduled"], d["active_campaigns"]) == (
        0,
        0,
        0,
        0,
    )
    assert d["content_created_change_pct"] is None and d["upcoming"] == [] and d["channels"] == []
    a = await get(client, alice, "/analytics?days=7")
    assert len(a["timeseries"]) == 7 and all(
        p["created"] == p["published"] == 0 for p in a["timeseries"]
    )
    assert [k["value"] for k in a["kpis"]] == [0, 0, 0, None]
    assert a["by_format"] == [] and a["recent_published"] == []


async def test_counts_follow_a_post_from_draft_to_published(
    client: AsyncClient, alice: Account
) -> None:
    await generate(client, alice, SeqLLM(GOOD))  # a second post, left as a draft
    item = await published_post(client, alice)

    d = await get(client, alice, "/dashboard/summary")
    assert (d["content_created"], d["published"], d["scheduled"]) == (2, 1, 0)
    [ig] = d["channels"]
    assert (ig["platform"], ig["in_progress"], ig["published"]) == ("instagram", 1, 1)

    a = await get(client, alice, "/analytics?days=30")
    kpis = {k["key"]: k for k in a["kpis"]}
    assert (kpis["created"]["value"], kpis["approved"]["value"], kpis["published"]["value"]) == (
        2,
        1,
        1,
    )
    assert kpis["review_hours"]["value"] is not None and kpis["review_hours"]["unit"] == "h"
    today = a["timeseries"][-1]
    assert (today["created"], today["published"]) == (2, 1)
    assert a["by_format"] == [{"format": "social_caption", "created": 2, "published": 1}]
    pipeline = {p["status"]: p["count"] for p in a["pipeline"]}
    assert (pipeline["draft"], pipeline["published"], pipeline["in_review"]) == (1, 1, 0)
    assert [c["id"] for c in a["recent_published"]] == [item["id"]]
    assert a["ai"]["llm_calls"] == 2 and a["ai"]["tokens"] > 0


async def test_usage_is_this_months_real_llm_calls(client: AsyncClient, alice: Account) -> None:
    await generate(client, alice, SeqLLM(GOOD))
    u = await get(client, alice, "/usage")
    assert (u["generations"], u["llm_calls"]) == (1, 1)
    assert u["tokens"] > 0 and u["budget_usd"] == 5.0
    month, year = u["period"].split()
    assert month in calendar.month_name and int(year) >= 2026


async def test_no_social_account_is_connected_yet(client: AsyncClient, alice: Account) -> None:
    rows = await get(client, alice, "/integrations")
    assert [(r["platform"], r["connected"], r["simulated"]) for r in rows] == [
        ("instagram", False, True),
        ("linkedin", False, True),
        ("facebook", False, True),
    ]


async def test_numbers_stay_inside_their_workspace(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    await generate(client, alice, SeqLLM(GOOD))
    assert (await get(client, bob, "/dashboard/summary"))["content_created"] == 0
    assert (await get(client, bob, "/usage"))["llm_calls"] == 0
    res = await client.get(f"{API}/analytics?days=3", headers=alice.headers)
    assert res.status_code == 422  # 7-90 days


async def test_due_posts_stay_in_upcoming_until_marked_posted(
    client: AsyncClient, alice: Account
) -> None:
    from datetime import UTC, datetime, timedelta

    from tests.test_push import schedule_at

    past = await schedule_at(client, alice, datetime.now(UTC) - timedelta(hours=2))
    later = await schedule_at(client, alice, datetime.now(UTC) + timedelta(days=1))
    d = (await client.get(f"{API}/dashboard/summary", headers=alice.headers)).json()
    assert [u["id"] for u in d["upcoming"]] == [past, later]  # the due one first
    assert d["scheduled"] == 2 and d["published"] == 0

    res = await client.post(f"{API}/content/{past}/posted", headers=alice.headers)
    assert res.status_code == 200
    d = (await client.get(f"{API}/dashboard/summary", headers=alice.headers)).json()
    assert [u["id"] for u in d["upcoming"]] == [later]
    assert d["published"] == 1
