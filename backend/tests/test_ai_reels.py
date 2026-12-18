"""AI reels: made from a description, behind an off switch; the script, the build (scene
pictures, AI voice, the edit list) and the limits."""

import io
import itertools
import json
import uuid
from pathlib import Path
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from PIL import Image
from sqlalchemy import select

from app.ai import reel_maker as maker
from app.ai import stock
from app.ai.llm.provider import FakeLLM, set_llm
from app.ai.tts import FakeTTS, set_tts
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.modules.content.models import LLMCall
from app.modules.reels import ai_jobs, ai_service
from app.modules.reels.models import VideoProject
from app.modules.reels.schemas import SceneIn
from app.video import render as ff
from app.video.edit import EditList
from tests.conftest import Account, FakePool

API = "/api/v1"

SCRIPT: dict[str, Any] = {
    "title": "Mango pickle launch",
    "hook": "Grandma's recipe is back",
    "scenes": [
        {
            "say": "Remember the taste of summer at grandma's house?",
            "say_roman": "",
            "on_screen": "ignored on the first scene",
            "visual": "a jar of mango pickle on a sunny kitchen table",
            "search": "mango pickle jar",
            "product": True,
        },
        {
            "say": "Raw mangoes, cold pressed mustard oil and slow sun curing.",
            "on_screen": "Sun cured",
            "visual": "raw mangoes cut on a wooden board",
            "search": "cutting raw mango",
            "product": False,
        },
        {"say": "   ", "on_screen": "", "visual": "", "search": "", "product": False},
        {
            "say": "Order yours today from the link in bio.",
            "on_screen": "Link in bio",
            "visual": "a parcel tied with string",
            "search": "parcel delivery",
            "product": False,
        },
    ],
    "caption": {
        "hook": "Grandma's mango pickle is back",
        "body": "Made in small batches.",
        "cta": "Order from the link in bio",
        "hashtags": ["#mangopickle", "#homemade"],
        "alt_text": "A jar of mango pickle",
    },
}


@pytest.fixture
def on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "ai_reel_enabled", True)
    monkeypatch.setattr(get_settings(), "pexels_api_key", "")
    set_llm(FakeLLM(data=SCRIPT))


@pytest.fixture
def fake_ffmpeg(monkeypatch: pytest.MonkeyPatch) -> list[list[str]]:
    """ffmpeg isn't run: every command just writes its output file."""
    ran: list[list[str]] = []

    async def run(cmd: list[str], **_kw: object) -> None:
        ran.append(cmd)
        Path(cmd[-1]).write_bytes(b"made")  # noqa: ASYNC240

    monkeypatch.setattr(ff, "run", run)
    return ran


def photo(color: str = "orange", size: tuple[int, int] = (800, 800), fmt: str = "PNG") -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA" if fmt == "PNG" else "RGB", size, color).save(buf, fmt)
    return buf.getvalue()


async def create(
    client: AsyncClient,
    acct: Account,
    body: dict[str, Any],
    photos: list[tuple[str, bytes]] | None = None,
) -> httpx.Response:
    """POST /ai-reels the way the form sends it: the request as JSON, plus photos."""
    files = [("photos", (name, data, "image/png")) for name, data in photos or []]
    return await client.post(
        f"{API}/ai-reels",
        data={"data": json.dumps(body)},
        files=files or None,
        headers=acct.headers,
    )


async def start(
    client: AsyncClient,
    acct: Account,
    photos: list[tuple[str, bytes]] | None = None,
    **extra: Any,
) -> dict[str, Any]:
    body = {"brand_id": acct.brand_id, "prompt": "Launch reel for our mango pickle", **extra}
    res = await create(client, acct, body, photos)
    assert res.status_code == 201, res.text
    return res.json()


async def get(client: AsyncClient, acct: Account, reel: str) -> dict[str, Any]:
    res = await client.get(f"{API}/reels/{reel}", headers=acct.headers)
    assert res.status_code == 200, res.text
    return res.json()


async def scripted(client: AsyncClient, acct: Account, **extra: Any) -> str:
    reel = (await start(client, acct, **extra))["id"]
    assert await ai_jobs.write_script(uuid.UUID(reel)) == "ready"
    return reel


# ---------------- the switch and the limits ----------------
async def test_ai_reels_are_off_until_turned_on(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "ai_reel_enabled", False)  # the default
    monkeypatch.setattr(get_settings(), "pexels_api_key", "")
    res = await client.get(f"{API}/ai-reels/settings", headers=alice.headers)
    assert res.status_code == 200
    body = res.json()
    assert body["enabled"] is False and body["stock_videos"] is False
    assert [v["id"] for v in body["voices"]] == [
        "female_clear",
        "female_light",
        "male_upbeat",
        "male_calm",
    ]
    assert body["lengths"] == [15, 30, 60]
    res = await create(client, alice, {"brand_id": alice.brand_id, "prompt": "A reel"})
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "ai_reel_off"


async def test_the_monthly_limit_and_the_ai_budget_stop_new_reels(
    client: AsyncClient, alice: Account, on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "ai_reel_monthly_limit", 1)
    await start(client, alice)
    res = await create(client, alice, {"brand_id": alice.brand_id, "prompt": "Another reel"})
    assert res.status_code == 409 and res.json()["error"]["code"] == "ai_reel_limit"

    monkeypatch.setattr(get_settings(), "ai_reel_monthly_limit", 10)
    async with get_sessionmaker()() as s:
        s.add(
            LLMCall(
                workspace_id=uuid.UUID(alice.workspace_id),
                purpose="content_create",
                model="m",
                prompt_version="v",
                cost_usd=get_settings().monthly_llm_budget_usd,
            )
        )
        await s.commit()
    res = await create(client, alice, {"brand_id": alice.brand_id, "prompt": "Another reel"})
    assert res.status_code == 409 and res.json()["error"]["code"] == "ai_budget"


# ---------------- the script ----------------
async def test_the_script_is_written_in_the_background(
    client: AsyncClient, alice: Account, on: None, fakes: FakePool
) -> None:
    body = await start(client, alice, seconds=15, voice="male_calm", style="playful")
    assert body["kind"] == "ai" and body["status"] == "draft"
    assert body["plan"]["script_status"] == "writing"
    assert ("ai_reel_script_job", (body["id"],), {}) in fakes.calls

    assert await ai_jobs.write_script(uuid.UUID(body["id"])) == "ready"
    reel = await get(client, alice, body["id"])
    plan = reel["plan"]
    assert plan["script_status"] == "ready"
    assert reel["title"] == "Mango pickle launch"
    assert plan["hook"] == "Grandma's recipe is back"
    assert [sc["say"][:8] for sc in plan["scenes"]] == ["Remember", "Raw mang", "Order yo"]
    assert plan["scenes"][0]["on_screen"] == ""  # the hook shows there
    assert plan["caption"]["hashtags"] == ["#mangopickle", "#homemade"]

    # Upload reels and AI reels are listed apart.
    res = await client.get(f"{API}/reels", headers=alice.headers)
    assert res.json()["items"] == []
    res = await client.get(f"{API}/ai-reels", headers=alice.headers)
    assert [r["id"] for r in res.json()["items"]] == [body["id"]]


async def test_product_photos_are_seen_by_the_ai_and_shown_in_the_reel(
    client: AsyncClient, alice: Account, on: None, fake_ffmpeg: list[list[str]]
) -> None:
    llm = FakeLLM(data=SCRIPT)
    set_llm(llm)
    set_tts(FakeTTS())
    body = await start(
        client, alice, photos=[("jar front.png", photo()), ("jar side.png", photo("green"))]
    )
    photos = body["plan"]["photos"]
    assert [p["name"] for p in photos] == ["jar front", "jar side"]
    res = await client.get(photos[0]["url"])
    assert res.status_code == 200 and res.headers["content-type"] == "image/jpeg"
    small = Image.open(io.BytesIO(res.content))
    assert small.format == "JPEG" and max(small.size) <= ai_service.THUMB_SIDE
    assert small.getpixel((10, 10))[0] > 200  # the see-through background became white

    reel = body["id"]
    assert await ai_jobs.write_script(uuid.UUID(reel)) == "ready"
    call = llm.calls[-1]
    assert call["images"] == 2
    assert "attached 2 photos of the product" in call["user"]

    await client.post(f"{API}/ai-reels/{reel}/build", headers=alice.headers)
    assert await ai_jobs.build(uuid.UUID(reel), None) == "done"
    plan = (await get(client, alice, reel))["plan"]
    # No stock videos: every scene shows a product photo, so no AI picture is paid for.
    sources = [sc["source"] for sc in plan["scenes"]]
    assert [s["kind"] for s in sources] == ["photo", "photo", "photo"]
    assert sources[0]["name"] == "jar front" and sources[1]["name"] == "jar side"
    stills = [c for c in fake_ffmpeg if "-vf" in c and "zoompan" in c[c.index("-vf") + 1]]
    assert stills and all("overlay" in c[c.index("-vf") + 1] for c in stills)
    async with get_sessionmaker()() as s:
        purposes = (await s.scalars(select(LLMCall.purpose))).all()
    assert "image_generate" not in purposes

    # Deleting the reel deletes its photos.
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.render_status = "done"
        await s.commit()
    res = await client.delete(f"{API}/reels/{reel}", headers=alice.headers)
    assert res.status_code == 204, res.text
    from app.core.storage import get_store

    with pytest.raises(Exception):  # noqa: B017
        await get_store().get(f"reels/{alice.workspace_id}/{reel}/photo-{photos[0]['id']}.jpg")


async def test_bad_or_too_many_photos_are_refused(
    client: AsyncClient, alice: Account, on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    body = {"brand_id": alice.brand_id, "prompt": "A reel"}
    res = await create(client, alice, body, [("notes.png", b"not a picture")])
    assert res.status_code == 415 and res.json()["error"]["code"] == "unsupported_file"
    monkeypatch.setattr(get_settings(), "ai_reel_max_photos", 1)
    res = await create(client, alice, body, [("a.png", photo()), ("b.png", photo())])
    assert res.status_code == 422 and res.json()["error"]["code"] == "too_many_photos"
    res = await create(client, alice, {"brand_id": alice.brand_id, "prompt": ""})
    assert res.status_code == 422
    res = await client.get(f"{API}/ai-reels", headers=alice.headers)
    assert res.json()["items"] == []  # nothing was made


async def test_a_script_the_ai_cant_write_says_so(
    client: AsyncClient, alice: Account, on: None
) -> None:
    set_llm(FakeLLM(error="overloaded"))
    reel = (await start(client, alice))["id"]
    assert await ai_jobs.write_script(uuid.UUID(reel)) == "failed"
    plan = (await get(client, alice, reel))["plan"]
    assert plan["script_status"] == "failed"
    assert "couldn't write the script" in plan["script_error"]


async def test_the_person_changes_the_script(client: AsyncClient, alice: Account, on: None) -> None:
    reel = await scripted(client, alice)
    scenes = (await get(client, alice, reel))["plan"]["scenes"]
    res = await client.patch(
        f"{API}/ai-reels/{reel}/script",
        json={
            "hook": "  Back by demand ",
            "voice": "female_light",
            "scenes": [
                {**scenes[0], "say": "Summer in a jar."},
                {"say": "A brand new scene.", "on_screen": "New"},
            ],
        },
        headers=alice.headers,
    )
    assert res.status_code == 200, res.text
    plan = res.json()["plan"]
    assert plan["hook"] == "Back by demand" and plan["voice"] == "female_light"
    assert plan["scenes"][0]["id"] == scenes[0]["id"]
    assert plan["scenes"][0]["say"] == "Summer in a jar."
    assert plan["scenes"][1]["id"] not in {sc["id"] for sc in scenes}
    res = await client.patch(
        f"{API}/ai-reels/{reel}/script",
        json={"scenes": [{"say": "Only one"}]},
        headers=alice.headers,
    )
    assert res.status_code == 422  # two scenes at least


# ---------------- the build ----------------
async def test_the_reel_is_built_from_the_script_and_rendered(
    client: AsyncClient, alice: Account, on: None, fakes: FakePool, fake_ffmpeg: list[list[str]]
) -> None:
    tts = FakeTTS()
    set_tts(tts)
    reel = await scripted(client, alice, voice="male_upbeat", style="clean")
    res = await client.post(f"{API}/ai-reels/{reel}/build", headers=alice.headers)
    assert res.status_code == 202, res.text
    assert res.json()["status"] == "building"
    assert res.json()["plan"]["build_status"] == "building"
    assert ("ai_reel_build_job", (reel, str(alice.user_id)), {}) in fakes.calls

    assert await ai_jobs.build(uuid.UUID(reel), uuid.UUID(alice.user_id)) == "done"
    body = await get(client, alice, reel)
    plan = body["plan"]
    assert body["status"] == "ready" and plan["build_status"] == "done"
    assert len(body["clips"]) == 3 and len(body["voices"]) == 3
    assert all(c["ready"] and c["width"] == 1080 and c["height"] == 1920 for c in body["clips"])
    # No stock key and no product photos: every scene gets an AI picture.
    assert [sc["source"]["kind"] for sc in plan["scenes"]] == ["ai", "ai", "ai"]
    assert [c["voice"] for c in tts.calls] == ["male_upbeat"] * 3
    assert tts.calls[0]["style"] == "Say this in a calm, warm way"

    edit = EditList.model_validate(body["edit"])
    assert [s.clip_id for s in edit.segments] == [c["id"] for c in body["clips"]]
    assert [s.transition for s in edit.segments] == ["none", "dissolve", "dissolve"]
    assert [v.id for v in edit.voiceovers] == [v["id"] for v in body["voices"]]
    assert edit.voiceovers[1].at == pytest.approx(edit.segments[0].length + maker.VOICE_LEAD)
    assert edit.hook.text == "Grandma's recipe is back" and edit.hook.font == "clean"
    assert [t.text for t in edit.texts] == ["Sun cured", "Link in bio"]
    assert edit.subtitles.on and edit.subtitles.lines
    assert body["ai"]["caption"]["hook"] == "Grandma's mango pickle is back"
    # Every clip runs on past its cut, so transitions have something to show.
    for seg, clip in zip(edit.segments, body["clips"], strict=True):
        assert clip["duration"] == pytest.approx(seg.end + maker.CLIP_EXTRA, abs=0.01)

    # The MP4 is queued right away; the spend is logged and added up.
    assert body["render_status"] == "queued"
    assert ("reel_render_job", (reel, str(alice.user_id)), {}) in fakes.calls
    async with get_sessionmaker()() as s:
        purposes = sorted(
            (await s.scalars(select(LLMCall.purpose).where(LLMCall.node == "reel_maker"))).all()
        )
    assert purposes == ["image_generate"] * 3 + ["reel_maker_script"] + ["reel_maker_voice"] * 3
    # 3 AI pictures, plus the voices (priced from their length when the model gives no count).
    pictures = 3 * get_settings().image_price_usd
    assert pictures < plan["cost_usd"] < pictures + 0.01


async def test_swapping_a_picture_keeps_the_voice(
    client: AsyncClient, alice: Account, on: None, fake_ffmpeg: list[list[str]]
) -> None:
    tts = FakeTTS()
    set_tts(tts)
    reel = await scripted(client, alice)
    await client.post(f"{API}/ai-reels/{reel}/build", headers=alice.headers)
    assert await ai_jobs.build(uuid.UUID(reel), None) == "done"
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.render_status = "done"
        await s.commit()
    scene = (await get(client, alice, reel))["plan"]["scenes"][1]
    res = await client.post(
        f"{API}/ai-reels/{reel}/scenes/{scene['id']}/swap", headers=alice.headers
    )
    assert res.status_code == 202, res.text
    assert await ai_jobs.build(uuid.UUID(reel), None) == "done"
    plan = (await get(client, alice, reel))["plan"]
    # AI picture -> the next choice, a plain card; no voice was made again.
    assert [sc["source"]["kind"] for sc in plan["scenes"]] == ["ai", "card", "ai"]
    assert len(tts.calls) == 3


async def test_a_voice_that_fails_leaves_the_script_to_try_again(
    client: AsyncClient, alice: Account, on: None, fake_ffmpeg: list[list[str]]
) -> None:
    set_tts(FakeTTS(error="quota"))
    reel = await scripted(client, alice)
    await client.post(f"{API}/ai-reels/{reel}/build", headers=alice.headers)
    assert await ai_jobs.build(uuid.UUID(reel), None) == "failed"
    body = await get(client, alice, reel)
    assert body["status"] == "draft"
    assert body["plan"]["build_status"] == "failed"
    assert "Try again" in body["plan"]["build_error"]


async def test_a_restart_marks_unfinished_work_failed(
    client: AsyncClient, alice: Account, on: None
) -> None:
    reel = await scripted(client, alice)
    await client.post(f"{API}/ai-reels/{reel}/build", headers=alice.headers)
    await ai_jobs.recover()
    body = await get(client, alice, reel)
    assert body["status"] == "draft" and body["plan"]["build_status"] == "failed"


# ---------------- the pieces ----------------
def test_parse_script_drops_empty_scenes_and_needs_two() -> None:
    script = maker.parse_script(SCRIPT, 30)
    assert len(script["scenes"]) == 3
    assert all(sc["pick"] == 0 and len(sc["id"]) == 8 for sc in script["scenes"])
    with pytest.raises(maker.ScriptError):
        maker.parse_script({"scenes": [{"say": "one"}]}, 30)
    many = {"scenes": [{"say": f"line {i}"} for i in range(20)]}
    assert len(maker.parse_script(many, 15)["scenes"]) == 5  # 15 s: 4 at most, +1 slack


def test_scene_timing_and_subtitle_lines() -> None:
    assert maker.scene_seconds(0.5) == maker.MIN_SCENE
    assert maker.scene_seconds(3.0) == pytest.approx(3.6)
    assert maker.scene_seconds(3.0, last=True) == pytest.approx(4.4)
    lines = maker.split_lines("word " * 20, chars=20)
    assert all(len(x) <= 20 for x in lines) and " ".join(lines) == ("word " * 20).strip()
    sc = maker.MadeScene("c1", "v1", 4.0, "a b c d e f g h i j " * 4, "")
    subs = maker.scene_subtitles(sc)
    assert subs[0].start == maker.VOICE_LEAD
    assert subs[-1].end == pytest.approx(maker.VOICE_LEAD + 4.0)
    assert all(a.end == pytest.approx(b.start) for a, b in itertools.pairwise(subs))


def test_hindi_subtitles_use_the_roman_letters() -> None:
    scene = {"say": "नमस्ते दोस्तों", "say_roman": "Namaste doston"}
    assert maker.subtitle_text(scene, "hi") == "Namaste doston"
    assert maker.subtitle_text(scene, "en") == "नमस्ते दोस्तों"
    assert maker.subtitle_text({"say": "नमस्ते", "say_roman": ""}, "hi") == ""


def test_picture_choices_put_the_products_own_photos_first() -> None:
    a, b = object(), object()
    product = {"product": True}
    other = {"product": False}
    videos = [{"id": "1"}, {"id": "2"}]
    got = ai_jobs.candidates(product, 1, [a, b], "https://x/p.jpg", videos)  # type: ignore[list-item]
    assert [k for k, _ in got] == ["product", "product", "page", "stock", "stock", "ai", "card"]
    assert got[0][1] is b  # scenes take turns with the photos
    got = ai_jobs.candidates(other, 0, [a], "https://x/p.jpg", [])  # type: ignore[list-item]
    assert [k for k, _ in got] == ["ai", "card"]
    # Photos uploaded with the reel come before everything for the product's scenes, and
    # before an AI picture (which costs money) for the others.
    up = [{"id": "p1"}, {"id": "p2"}]
    got = ai_jobs.candidates(product, 1, [a], None, videos, up)  # type: ignore[list-item]
    assert [k for k, _ in got] == ["photo", "photo", "product", "stock", "stock", "ai", "card"]
    assert got[0][1]["id"] == "p2"
    got = ai_jobs.candidates(other, 0, [a], None, videos, up)  # type: ignore[list-item]
    assert [k for k, _ in got] == ["stock", "stock", "photo", "photo", "ai", "card"]


def test_merging_keeps_what_was_made_for_a_kept_scene() -> None:
    old = [
        {"id": "s1", "say": "a", "search": "tea", "visual": "cup", "stock": [1], "ai_picture": {}},
        {"id": "s2", "say": "b", "search": "rain", "visual": "sky", "stock": [2], "pick": 3},
    ]
    out = ai_service.merge_scenes(
        old,
        [
            SceneIn(id="s1", say="new words", search="tea", visual="cup"),
            SceneIn(id="s2", say="b", search="storm", visual="sky"),
        ],
    )
    assert out[0]["stock"] == [1] and "ai_picture" in out[0] and out[0]["say"] == "new words"
    assert "stock" not in out[1] and out[1]["pick"] == 3


def test_the_still_picture_motion_commands() -> None:
    cmd = ff.image_scene_command("in.png", 2.0, "out.mp4", "zoom_in")
    vf = cmd[cmd.index("-vf") + 1]
    assert "zoompan=z='1+0.12*on/59'" in vf and "s=1080x1920" in vf
    assert cmd[cmd.index("-frames:v") + 1] == "60" and "-an" in cmd
    assert "overlay" not in vf
    cmd = ff.image_scene_command("in.png", 2.0, "out.mp4", "zoom_in", fit=True)
    vf = cmd[cmd.index("-vf") + 1]
    assert "boxblur" in vf and "force_original_aspect_ratio=decrease" in vf and "overlay" in vf
    cmd = ff.video_scene_command("in.mp4", 3.5, "out.mp4")
    assert cmd[cmd.index("-stream_loop") + 1] == "-1" and cmd[cmd.index("-t") + 1] == "3.5"
    cmd = ff.pcm_voice_command("v.pcm", "v.m4a")
    assert cmd[cmd.index("-f") + 1] == "s16le" and cmd[cmd.index("-ar") + 1] == "24000"


async def test_stock_videos_from_pexels(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "pexels_api_key", "k")
    seen: list[httpx.Request] = []

    def answer(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(
            200,
            json={
                "videos": [
                    {
                        "id": 7,
                        "url": "https://www.pexels.com/video/7/",
                        "duration": 9,
                        "user": {"name": "Asha"},
                        "video_files": [
                            {
                                "link": "https://v/4k.mp4",
                                "file_type": "video/mp4",
                                "width": 2160,
                                "height": 3840,
                            },
                            {
                                "link": "https://v/hd.mp4",
                                "file_type": "video/mp4",
                                "width": 1080,
                                "height": 1920,
                            },
                            {
                                "link": "https://v/sd.mp4",
                                "file_type": "video/mp4",
                                "width": 540,
                                "height": 960,
                            },
                        ],
                    },
                    {"id": 8, "video_files": []},
                ]
            },
        )

    stock.set_transport(httpx.MockTransport(answer))
    try:
        found = await stock.search("masala chai")
    finally:
        stock.set_transport(None)
    assert [v.link for v in found] == ["https://v/hd.mp4"]
    assert found[0].author == "Asha"
    assert seen[0].headers["Authorization"] == "k"
    assert seen[0].url.params["orientation"] == "portrait"
