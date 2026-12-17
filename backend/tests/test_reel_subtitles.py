"""Reel subtitles: timed lines in clip time, placed on the reel, burned in, made by the AI."""

import uuid
from typing import Any

from httpx import AsyncClient
from sqlalchemy import select

from app.ai import reels as reels_ai
from app.core.db import get_sessionmaker
from app.core.storage import get_store
from app.modules.content.models import LLMCall
from app.modules.reels import jobs
from app.modules.reels.models import VideoProject
from app.video import render as ff
from app.video.edit import EditList, subtitle_windows
from tests.conftest import Account, FakePool
from tests.test_reels import API, ready_reel

CLIPS = [{"id": "c1", "duration": 10.0}, {"id": "c2", "duration": 5.0}]


def subs_edit(lines: list[dict[str, Any]], **subs: Any) -> EditList:
    """Clip 1 from 2 s to 8 s at 1x, then clip 2 from 0 to 4 s at 2x (a 8 s reel)."""
    return EditList.model_validate(
        {
            "segments": [
                {"id": "s1", "clip_id": "c1", "start": 2, "end": 8},
                {"id": "s2", "clip_id": "c2", "start": 0, "end": 4, "speed": 2},
            ],
            "subtitles": {"on": True, "lines": lines, **subs},
        }
    )


def line(i: int, clip: str, start: float, end: float, text: str = "hi") -> dict[str, Any]:
    return {"id": f"l{i}", "clip_id": clip, "start": start, "end": end, "text": text}


# ---------------- placing lines on the reel ----------------
def test_lines_follow_trims_order_and_speed() -> None:
    edit = subs_edit(
        [
            line(1, "c1", 0, 1, "cut away"),  # before the trim: never shown
            line(2, "c1", 3, 4, "first"),
            line(3, "c2", 1, 3, "fast"),  # 2x: half as long
            line(4, "c1", 7.5, 9, "cut short"),  # runs past the trim
        ]
    )
    assert subtitle_windows(edit) == [
        (1.0, 2.0, "first"),
        (5.5, 6.0, "cut short"),
        (6.5, 7.5, "fast"),
    ]


def test_lines_never_stack_and_slivers_are_dropped() -> None:
    edit = subs_edit(
        [
            line(1, "c1", 3, 5, "one"),
            line(2, "c1", 4, 6, "two"),  # starts while one shows: one ends there
            line(3, "c1", 6, 6.1, "blip"),  # too short to read
        ]
    )
    assert subtitle_windows(edit) == [(1.0, 2.0, "one"), (2.0, 4.0, "two")]


def test_shift_moves_every_line_and_off_shows_none() -> None:
    lines = [line(1, "c1", 3, 4, "first")]
    assert subtitle_windows(subs_edit(lines, shift=0.5)) == [(1.5, 2.5, "first")]
    assert subtitle_windows(subs_edit(lines, on=False)) == []
    assert subtitle_windows(subs_edit([line(1, "c1", 3, 4, "   ")])) == []


def test_subtitles_default_to_small_still_text_low_on_screen() -> None:
    subs = EditList().subtitles
    assert subs.on is False and subs.lines == []
    assert subs.y == 0.78 and subs.size == "s" and subs.style == "box"


# ---------------- burning them in ----------------
def test_final_command_draws_each_line_still_and_under_the_hook() -> None:
    edit = subs_edit([line(1, "c1", 3, 4, "first"), line(2, "c2", 1, 3, "fast")])
    edit = edit.model_copy(update={"hook": edit.hook.model_copy(update={"text": "Hook"})})
    cmd = ff.final_command(
        "/w/parts.txt",
        edit,
        "/w/out.mp4",
        "/w/hook.txt",
        subtitle_files=["/w/sub-000.txt", "/w/sub-001.txt"],
    )
    vf = cmd[cmd.index("-vf") + 1]
    assert vf.count("drawtext") == 3
    assert "textfile=/w/sub-000.txt" in vf and "enable='between(t,1,2)'" in vf
    assert "textfile=/w/sub-001.txt" in vf and "enable='between(t,6.5,7.5)'" in vf
    assert vf.index("sub-001") < vf.index("hook.txt")  # the hook sits on top
    sub = vf[vf.index("sub-000") : vf.index("sub-001")]
    assert ":alpha='1':" in sub and "y='h*0.78-text_h/2+0'" in sub
    # Words are drawn as said: "50%" or a backslash is never read as an ffmpeg code.
    assert vf.count("expansion=none") == 3


# ---------------- reading the AI's lines ----------------
def test_reading_the_subtitles_answer() -> None:
    data = {
        "lines": [
            {"clip": 2, "start": 1, "end": 2.5, "text": "  second  clip "},
            {"clip": 1, "start": 4, "end": 99, "text": "clamped to the clip"},
            {"clip": 1, "start": 1, "end": 2, "text": ""},  # no words
            {"clip": 3, "start": 1, "end": 2, "text": "no such clip"},
            {"clip": 1, "start": 2, "end": 2.1, "text": "too short"},
            "junk",
        ]
    }
    out = reels_ai.parse_subtitles(data, CLIPS)
    assert [(x["clip_id"], x["start"], x["end"], x["text"]) for x in out] == [
        ("c1", 4.0, 10.0, "clamped to the clip"),
        ("c2", 1.0, 2.5, "second clip"),
    ]
    assert all(x["id"].startswith("sub-") for x in out)
    assert reels_ai.parse_subtitles({"lines": []}, CLIPS) == []


# ---------------- the endpoint and the job ----------------
async def _previews() -> None:
    store = get_store()
    await store.put("p-c1", b"video", "video/mp4")
    await store.put("p-c2", b"video", "video/mp4")


async def test_making_subtitles_fills_the_edit_and_turns_them_on(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    reel = await ready_reel(client, alice)
    # The person picked a look first: making subtitles keeps it.
    edit = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()["edit"]
    edit["subtitles"] = {"style": "outline", "color": "#ffd60a"}
    await client.patch(f"{API}/reels/{reel}", json={"edit": edit}, headers=alice.headers)

    res = await client.post(f"{API}/reels/{reel}/subtitles", headers=alice.headers)
    assert res.status_code == 202 and res.json()["subs_status"] == "running"
    assert fakes.calls[-1][0] == "reel_subtitles_job"

    await _previews()
    fake = reels_ai.FakeVideoAI(
        {"lines": [{"clip": 1, "start": 0.5, "end": 2, "text": "Namaste, welcome back"}]}
    )
    reels_ai.set_video_ai(fake)
    try:
        assert await jobs.run_subtitles(uuid.UUID(reel)) == "done"
    finally:
        reels_ai.set_video_ai(None)
    assert fake.calls[0]["videos"] == 2
    assert fake.calls[0]["schema"] is reels_ai.SUBS_SCHEMA
    assert "spoken language" in fake.calls[0]["user"]

    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert data["subs_status"] == "done" and data["subs_error"] is None
    subs = data["edit"]["subtitles"]
    assert subs["on"] is True and subs["style"] == "outline" and subs["color"] == "#ffd60a"
    assert [(x["clip_id"], x["text"]) for x in subs["lines"]] == [("c1", "Namaste, welcome back")]
    async with get_sessionmaker()() as s:
        call = await s.scalar(select(LLMCall).where(LLMCall.purpose == "reel_subtitles"))
        assert call is not None and call.prompt_version == "reel_subtitles/v1"


async def test_no_speech_and_ai_failures_are_said_plainly(
    client: AsyncClient, alice: Account
) -> None:
    reel = await ready_reel(client, alice)
    await _previews()
    reels_ai.set_video_ai(reels_ai.FakeVideoAI({"lines": []}))
    try:
        assert await jobs.run_subtitles(uuid.UUID(reel)) == "empty"
    finally:
        reels_ai.set_video_ai(None)
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert data["subs_status"] == "failed" and "No speech was heard" in data["subs_error"]
    assert data["edit"]["subtitles"]["on"] is False

    reels_ai.set_video_ai(reels_ai.FakeVideoAI(error="LLM API error 503: overloaded"))
    try:
        assert await jobs.run_subtitles(uuid.UUID(reel)) == "failed"
    finally:
        reels_ai.set_video_ai(None)
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert data["subs_error"].startswith("The AI couldn't listen to the video")


async def test_saved_lines_of_a_missing_clip_are_dropped(
    client: AsyncClient, alice: Account
) -> None:
    reel = await ready_reel(client, alice)
    edit = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()["edit"]
    edit["subtitles"] = {
        "on": True,
        "lines": [line(1, "c1", 1, 2, "kept"), line(2, "gone", 1, 2, "dropped")],
    }
    res = await client.patch(f"{API}/reels/{reel}", json={"edit": edit}, headers=alice.headers)
    assert res.status_code == 200, res.text
    assert [x["text"] for x in res.json()["edit"]["subtitles"]["lines"]] == ["kept"]


async def test_subtitles_need_the_videos_ready_and_an_interrupted_run_fails(
    client: AsyncClient, alice: Account
) -> None:
    reel = await ready_reel(client, alice)
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.status = "preparing"
        await s.commit()
    res = await client.post(f"{API}/reels/{reel}/subtitles", headers=alice.headers)
    assert res.status_code == 409
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.status, p.subs_status = "ready", "running"
        await s.commit()
    await jobs.recover()
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert data["subs_status"] == "failed" and "interrupted" in data["subs_error"]
