"""Background music: uploading a song, serving it, mixing it under the reel."""

import uuid

import httpx
import pytest
from httpx import AsyncClient

from app.core.db import get_sessionmaker
from app.core.storage import get_store
from app.modules.reels import service as reel_service
from app.modules.reels.models import VideoProject
from app.video import render as ff
from app.video.edit import EditList
from app.video.probe import VideoError, parse_audio
from tests.conftest import Account
from tests.test_reels import API, ready_reel


@pytest.fixture
def fake_song(monkeypatch: pytest.MonkeyPatch) -> dict[str, float]:
    """ffprobe isn't run in tests: every song "is" this long; bad.mp3 has no sound."""
    state = {"duration": 95.0}

    async def probe_audio(path: str) -> float:
        if path.endswith(".ogg"):
            raise VideoError("This file has no sound in it.")
        return state["duration"]

    monkeypatch.setattr(reel_service, "probe_audio", probe_audio)
    return state


async def put_song(
    client: AsyncClient, acct: Account, reel: str, name: str = "beat.mp3", size: int = 500
) -> httpx.Response:
    return await client.post(
        f"{API}/reels/{reel}/music",
        files={"file": (name, b"\1" * size, "audio/mpeg")},
        headers=acct.headers,
    )


def mixed(**music: object) -> list[str]:
    edit = EditList.model_validate({"music": {"on": True, **music}})
    return ff.final_command("parts.txt", edit, "out.mp4", None, music_file="s.mp3", seconds=12)


async def test_a_song_is_uploaded_served_replaced_and_removed(
    client: AsyncClient, alice: Account, fake_song: dict[str, float]
) -> None:
    reel = await ready_reel(client, alice)
    res = await put_song(client, alice, reel)
    assert res.status_code == 200, res.text
    music = res.json()["music"]
    assert music["name"] == "beat.mp3" and music["duration"] == 95.0
    assert music["url"].startswith(f"/api/v1/media/reels/{reel}/music-{music['id']}?")
    store = get_store()
    first = [k for k in store.objects if "/music-" in k]  # type: ignore[attr-defined]
    assert len(first) == 1 and first[0].endswith(".mp3")

    # The song is served in parts, like the videos, so the preview can play it.
    part = await client.get(music["url"], headers={"Range": "bytes=0-9"})
    assert part.status_code == 206 and part.content == b"\1" * 10
    assert part.headers["content-type"] == "audio/mpeg"

    # A new song replaces the old one (and its file).
    res = await put_song(client, alice, reel, "voice.m4a")
    assert res.json()["music"]["name"] == "voice.m4a"
    now = [k for k in store.objects if "/music-" in k]  # type: ignore[attr-defined]
    assert len(now) == 1 and now[0].endswith(".m4a")
    assert (await client.get(music["url"])).status_code == 404

    # Turned on in the edit, then removed: gone, and turned off.
    await client.patch(
        f"{API}/reels/{reel}", json={"edit": {"music": {"on": True}}}, headers=alice.headers
    )
    res = await client.delete(f"{API}/reels/{reel}/music", headers=alice.headers)
    assert res.status_code == 200
    assert res.json()["music"] is None and res.json()["edit"]["music"]["on"] is False
    assert not [k for k in store.objects if "/music-" in k]  # type: ignore[attr-defined]


async def test_songs_are_checked(
    client: AsyncClient, alice: Account, fake_song: dict[str, float]
) -> None:
    reel = await ready_reel(client, alice)
    res = await put_song(client, alice, reel, "notes.txt")
    assert res.status_code == 415
    res = await put_song(client, alice, reel, "noise.ogg")
    assert res.status_code == 422 and "no sound" in res.json()["error"]["message"]
    fake_song["duration"] = 20 * 60
    res = await put_song(client, alice, reel)
    assert res.status_code == 422 and "15 min" in res.json()["error"]["message"]
    res = await put_song(client, alice, reel, size=26 * 1024 * 1024)
    assert res.status_code == 413
    # Not while the reel is being made.
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.render_status = "rendering"
        await s.commit()
    fake_song["duration"] = 30
    assert (await put_song(client, alice, reel)).status_code == 409


async def test_other_workspaces_cant_add_a_song(
    client: AsyncClient, alice: Account, bob: Account, fake_song: dict[str, float]
) -> None:
    reel = await ready_reel(client, alice)
    assert (await put_song(client, bob, reel)).status_code == 404


def test_the_song_is_mixed_under_the_reel_from_its_start_and_looped() -> None:
    cmd = mixed(start=30, volume=25)
    assert cmd[cmd.index("-i", cmd.index("-stream_loop")) + 1] == "s.mp3"
    graph = cmd[cmd.index("-filter_complex") + 1]
    assert "[1:a:0]atrim=start=30,asetpts=PTS-STARTPTS,atrim=duration=12" in graph
    assert "volume=0.25" in graph
    assert "afade=t=in:d=1" in graph and "afade=t=out:st=10:d=2" in graph
    assert "amix=inputs=2:duration=first" in graph and "normalize=0" in graph
    assert cmd[cmd.index("-map") : cmd.index("-map") + 4] == ["-map", "0:v:0", "-map", "[a]"]
    assert "-af" not in cmd  # the reel's own sound is cleaned up inside the graph


def test_no_fades_and_the_reels_own_sound_settings_still_apply() -> None:
    edit = EditList.model_validate(
        {
            "music": {"on": True, "fade_in": False, "fade_out": False},
            "audio": {"volume": 50, "clean_voice": True},
        }
    )
    cmd = ff.final_command(
        "p.txt", edit, "o.mp4", None, audio_list="a.txt", music_file="s.mp3", seconds=8
    )
    graph = cmd[cmd.index("-filter_complex") + 1]
    assert "afade" not in graph
    assert graph.startswith("[1:a:0]volume=0.5,highpass") and "loudnorm" in graph
    assert "[2:a:0]atrim" in graph  # the song comes after the separate sound pieces


def test_without_a_song_the_sound_is_as_before() -> None:
    cmd = ff.final_command("p.txt", EditList(), "o.mp4", None)
    assert "-filter_complex" not in cmd and "-stream_loop" not in cmd
    assert cmd[cmd.index("-af") + 1] == "aresample=48000"


def test_reading_a_songs_length() -> None:
    data = {"streams": [{"codec_type": "audio", "duration": "184.21"}]}
    assert parse_audio(data) == 184.21
    with pytest.raises(VideoError):
        parse_audio({"streams": [{"codec_type": "video"}]})
    with pytest.raises(VideoError):
        parse_audio({"streams": [{"codec_type": "audio", "duration": "0.2"}]})
