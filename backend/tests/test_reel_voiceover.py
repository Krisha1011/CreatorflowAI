"""Voiceovers: recording uploaded, made into M4A, placed on the reel and mixed in."""

import uuid
from pathlib import Path

import httpx
import pytest
from httpx import AsyncClient

from app.core.db import get_sessionmaker
from app.core.storage import get_store
from app.modules.reels import service as reel_service
from app.modules.reels.models import VideoProject
from app.video import render as ff
from app.video.edit import EditList, Voiceover
from app.video.probe import VideoError
from tests.conftest import Account
from tests.test_reels import API, ready_reel


@pytest.fixture
def fake_ffmpeg(monkeypatch: pytest.MonkeyPatch) -> dict[str, float]:
    """ffmpeg isn't run in tests: the "M4A" is written, and every voice is this long.
    A recording of 0x03 bytes can't be read."""
    state = {"duration": 4.5}

    async def run(cmd: list[str], **_kw: object) -> None:
        if Path(cmd[cmd.index("-i") + 1]).read_bytes()[:1] == b"\3":  # noqa: ASYNC240
            raise VideoError("unreadable")
        Path(cmd[-1]).write_bytes(b"m4a")  # noqa: ASYNC240

    async def probe_audio(_path: str, min_seconds: float = 1.0) -> float:
        return state["duration"]

    monkeypatch.setattr(ff, "run", run)
    monkeypatch.setattr(reel_service, "probe_audio", probe_audio)
    return state


async def record(
    client: AsyncClient,
    acct: Account,
    reel: str,
    name: str = "voiceover.webm",
    size: int = 300,
    byte: bytes = b"\2",
) -> httpx.Response:
    return await client.post(
        f"{API}/reels/{reel}/voices",
        files={"file": (name, byte * size, "audio/webm")},
        headers=acct.headers,
    )


async def test_a_recording_is_saved_placed_served_and_removed(
    client: AsyncClient, alice: Account, fake_ffmpeg: dict[str, float]
) -> None:
    reel = await ready_reel(client, alice)
    res = await record(client, alice, reel)
    assert res.status_code == 201, res.text
    voice = res.json()["voices"][0]
    assert voice["duration"] == 4.5
    assert voice["url"].startswith(f"/api/v1/media/reels/{reel}/voice-{voice['id']}?")
    store = get_store()
    keys = [k for k in store.objects if "/voice-" in k]  # type: ignore[attr-defined]
    assert keys == [f"reels/{alice.workspace_id}/{reel}/voice-{voice['id']}.m4a"]
    served = await client.get(voice["url"])
    assert served.status_code == 200 and served.content == b"m4a"
    assert served.headers["content-type"] == "audio/mp4"

    # Placed on the reel; a voiceover pointing at no recording is dropped on save.
    res = await client.patch(
        f"{API}/reels/{reel}",
        json={
            "edit": {
                "voiceovers": [
                    {"id": voice["id"], "at": 2.5, "volume": 120},
                    {"id": "nope", "at": 1},
                ]
            }
        },
        headers=alice.headers,
    )
    assert res.json()["edit"]["voiceovers"] == [{"id": voice["id"], "at": 2.5, "volume": 120}]

    # Removing it deletes the file and takes it off the edit.
    res = await client.delete(f"{API}/reels/{reel}/voices/{voice['id']}", headers=alice.headers)
    assert res.status_code == 200
    assert res.json()["voices"] == [] and res.json()["edit"]["voiceovers"] == []
    assert not [k for k in store.objects if "/voice-" in k]  # type: ignore[attr-defined]
    missing = await client.delete(f"{API}/reels/{reel}/voices/{voice['id']}", headers=alice.headers)
    assert missing.status_code == 404


async def test_recordings_are_checked(
    client: AsyncClient, alice: Account, bob: Account, fake_ffmpeg: dict[str, float]
) -> None:
    reel = await ready_reel(client, alice)
    assert (await record(client, alice, reel, "notes.txt")).status_code == 415
    assert (await record(client, alice, reel, size=0)).status_code == 422
    res = await record(client, alice, reel, byte=b"\3")
    assert res.status_code == 422 and "record" in res.json()["error"]["message"]
    fake_ffmpeg["duration"] = 200
    res = await record(client, alice, reel)
    assert res.status_code == 422 and "3 min" in res.json()["error"]["message"]
    assert (await record(client, bob, reel)).status_code == 404
    fake_ffmpeg["duration"] = 3
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.voices = [
            {"id": f"v{i}", "name": "x", "key": f"k{i}", "mime": "audio/mp4", "duration": 1}
            for i in range(10)
        ]
        await s.commit()
    res = await record(client, alice, reel)
    assert res.status_code == 422 and "up to 10" in res.json()["error"]["message"]


def test_voiceovers_are_mixed_in_at_their_place_and_lower_the_rest() -> None:
    edit = EditList.model_validate({"music": {"on": True, "fade_in": False, "fade_out": False}})
    voices = [("a.m4a", Voiceover(id="a", at=2, volume=80), 3.0)]
    voices.append(("b.m4a", Voiceover(id="b", at=9, volume=100), 5.0))
    cmd = ff.final_command(
        "p.txt", edit, "o.mp4", None, music_file="s.mp3", voice_files=voices, seconds=12
    )
    inputs = [cmd[i + 1] for i, x in enumerate(cmd) if x == "-i"]
    assert inputs == ["p.txt", "s.mp3", "a.m4a", "b.m4a"]
    graph = cmd[cmd.index("-filter_complex") + 1]
    assert "[2:a:0]aresample=48000" in graph and "volume=0.8,adelay=2000:all=1[o0]" in graph
    assert "adelay=9000:all=1[o1]" in graph
    # The clips' sound and the music drop while a voice speaks (the last one until the end).
    duck = "volume=0.3:enable='between(t,2,5)+between(t,9,12)'"
    assert graph.count(duck) == 2
    assert "[v0][m0][o0][o1]amix=inputs=4:duration=first" in graph


def test_without_ducking_or_music_the_voices_still_join() -> None:
    edit = EditList.model_validate({"audio": {"duck": False}})
    cmd = ff.final_command(
        "p.txt",
        edit,
        "o.mp4",
        None,
        voice_files=[("a.m4a", Voiceover(id="a", at=0), 2.0)],
        seconds=6,
    )
    graph = cmd[cmd.index("-filter_complex") + 1]
    assert "enable=" not in graph and "[v0][o0]amix=inputs=2" in graph
    assert "-stream_loop" not in cmd


def test_a_recording_is_made_into_m4a() -> None:
    cmd = ff.voice_command("in.webm", "out.m4a")
    assert cmd[cmd.index("-i") + 1] == "in.webm" and cmd[-1] == "out.m4a"
    assert cmd[cmd.index("-c:a") + 1] == "aac" and "-vn" in cmd
