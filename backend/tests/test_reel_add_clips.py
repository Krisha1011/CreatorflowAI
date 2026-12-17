"""Adding clips to a reel while editing it: uploaded, prepared, then put at the end."""

import uuid
from typing import Any

import pytest
from httpx import AsyncClient

from app.core.db import get_sessionmaker
from app.modules.reels import jobs
from app.modules.reels.models import VideoProject
from app.video.probe import ClipInfo, VideoError
from tests.conftest import Account, FakePool
from tests.test_reels import API, fake_probe, ready_reel, upload  # noqa: F401 - a fixture


@pytest.fixture
def fake_previews(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """ffmpeg isn't run in tests: a clip named bad.mp4 "can't be read"."""
    made: list[str] = []

    async def make(c: dict[str, Any], base: str, _tmp: str) -> None:
        if c["name"] == "bad.mp4":
            raise VideoError("unreadable")
        made.append(c["name"])
        c["preview_key"], c["thumbs"] = f"{base}/preview-{c['id']}.mp4", 3

    monkeypatch.setattr(jobs, "_make_preview", make)
    return made


async def test_a_clip_added_while_editing_joins_the_end_of_the_timeline(
    client: AsyncClient,
    alice: Account,
    fake_probe: dict[str, ClipInfo],  # noqa: F811
    fake_previews: list[str],
    fakes: FakePool,
) -> None:
    reel = await ready_reel(client, alice)
    # The person already trimmed the first piece: that stays.
    edit = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()["edit"]
    edit["segments"][0]["end"] = 5
    await client.patch(f"{API}/reels/{reel}", json={"edit": edit}, headers=alice.headers)

    res = await upload(client, alice, reel, name="forgot.mp4")
    assert res.status_code == 201, res.text
    data = res.json()
    assert data["status"] == "ready"  # the editor stays open
    added = data["clips"][-1]
    assert added["name"] == "forgot.mp4" and added["ready"] is False

    res = await client.post(f"{API}/reels/{reel}/start", headers=alice.headers)
    assert res.status_code == 202 and res.json()["status"] == "ready"
    assert fakes.calls[-1][0] == "reel_add_clips_job"

    assert await jobs.add_clips(uuid.UUID(reel)) == "done"
    assert fake_previews == ["forgot.mp4"]  # only the new clip is prepared
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert data["clips"][-1]["ready"] is True and data["error"] is None
    segs = data["edit"]["segments"]
    assert [(s["clip_id"], s["start"], s["end"]) for s in segs] == [
        ("c1", 0, 5),
        ("c2", 0, 6),
        (added["id"], 0, 20),
    ]
    # Nothing left to add: a restart finds no work.
    assert uuid.UUID(reel) not in await jobs.adding()


async def test_a_clip_that_cant_be_read_is_taken_out_and_named(
    client: AsyncClient,
    alice: Account,
    fake_probe: dict[str, ClipInfo],  # noqa: F811
    fake_previews: list[str],
) -> None:
    reel = await ready_reel(client, alice)
    await upload(client, alice, reel, name="good.mp4")
    await upload(client, alice, reel, name="bad.mp4")
    assert uuid.UUID(reel) in await jobs.adding()
    assert await jobs.add_clips(uuid.UUID(reel)) == "done"
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert [c["name"] for c in data["clips"]] == ["a.mp4", "b.mp4", "good.mp4"]
    assert data["error"] == "bad.mp4 couldn't be added. Try again, or try another video."
    assert len(data["edit"]["segments"]) == 3


async def test_no_clips_are_added_while_the_reel_is_being_made(
    client: AsyncClient,
    alice: Account,
    fake_probe: dict[str, ClipInfo],  # noqa: F811
) -> None:
    reel = await ready_reel(client, alice)
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.render_status = "rendering"
        await s.commit()
    res = await upload(client, alice, reel)
    assert (
        res.status_code == 409 and "Wait until the reel is made" in res.json()["error"]["message"]
    )
