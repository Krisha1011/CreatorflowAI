"""Reel editor: the edit list -> ffmpeg commands, reading the AI's JSON, uploads and their
limits, the monthly reel limit, the content flow for reels, clearing old uploads and
posting a reel to (a fake) Instagram. No ffmpeg, Gemini or Meta is called."""

import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.ai import reels as reels_ai
from app.core.db import get_sessionmaker
from app.core.errors import AppError
from app.core.storage import get_store
from app.modules.brands.models import Brand
from app.modules.content.models import ContentAsset, ContentVersion, LLMCall
from app.modules.integrations import instagram
from app.modules.publishing.publisher import PublishError
from app.modules.reels import jobs
from app.modules.reels import service as reel_service
from app.modules.reels.models import VideoProject
from app.video import render as ff
from app.video.edit import Crop, Cut, EditList, Segment, cutaway_windows, picture_plan
from app.video.probe import ClipInfo, VideoError, parse
from tests.conftest import Account, FakePool
from tests.test_instagram import graph  # noqa: F401 - the fake Graph API fixture

API = "/api/v1"


def info(**kw: Any) -> ClipInfo:
    base = dict(
        duration=12.0,
        fps=30.0,
        width=1080,
        height=1920,
        rotation=0,
        hdr=False,
        has_audio=True,
        codec="h264",
    )
    return ClipInfo(**{**base, **kw})  # type: ignore[arg-type]


def edit_with(**kw: Any) -> EditList:
    seg = Segment(id="s1", clip_id="c1", start=2, end=8, speed=1.0)
    return EditList.model_validate({"segments": [seg.model_dump()], **kw})


# ---------------- edit list -> ffmpeg ----------------
def test_segment_command_cuts_speeds_and_frames_the_piece() -> None:
    seg = Segment(id="s1", clip_id="c1", start=2, end=8, speed=2.0)
    piece = ff.Piece(segment=seg, path="/work/raw.mov", info=info(hdr=True))
    cmd = ff.segment_command(piece, EditList(segments=[seg]), "/work/part.mkv")
    assert cmd[cmd.index("-ss") + 1] == "2" and cmd[cmd.index("-t") + 1] == "6"
    vf = cmd[cmd.index("-vf") + 1]
    assert vf.startswith("setpts=(PTS-STARTPTS)/2,")
    assert "tonemap=tonemap=hable" in vf  # HDR -> normal colour
    assert "crop=1080:1920" in vf and "fps=30" in vf and "format=yuv420p" in vf
    assert cmd[cmd.index("-af") + 1].startswith("atempo=2,")
    assert cmd[-1] == "/work/part.mkv"


def test_silent_clips_get_silence_and_small_clips_are_cleaned_before_enlarging() -> None:
    seg = Segment(id="s1", clip_id="c1", start=0, end=4)
    piece = ff.Piece(segment=seg, path="/work/a.mp4", info=info(has_audio=False, width=480))
    cmd = ff.segment_command(piece, EditList(segments=[seg], auto_enhance=True), "/work/p.mkv")
    assert "anullsrc=r=48000:cl=stereo" in cmd
    assert cmd[cmd.index("-map", cmd.index("-map") + 1) + 1] == "1:a:0"
    assert "hqdn3d" in cmd[cmd.index("-vf") + 1]
    assert "tonemap" not in cmd[cmd.index("-vf") + 1]


def test_crop_fill_and_fit() -> None:
    fill = ff.frame_filter(Crop(mode="fill", x=0.25, y=1, zoom=1.5))
    assert "scale=1620:2880:force_original_aspect_ratio=increase" in fill
    assert fill.endswith("crop=1080:1920:(iw-1080)*0.25:(ih-1920)*1")
    fit = ff.frame_filter(Crop(mode="fit"))
    assert "force_original_aspect_ratio=decrease" in fit and "pad=1080:1920" in fit


def test_final_command_colour_hook_audio_and_output() -> None:
    edit = edit_with(
        adjust={"brightness": 20, "sharpness": 50},
        look={"name": "vivid", "strength": 50},
        auto_enhance=True,
        hook={"on": True, "text": "Wait for it", "y": 0.3, "seconds": 2.5},
        audio={"volume": 80, "clean_voice": True},
    )
    cmd = ff.final_command("/work/parts.txt", edit, "/work/reel.mp4", "/work/hook.txt")
    vf = cmd[cmd.index("-vf") + 1]
    # vivid at half strength: contrast +9 and saturation +22.5 on top of the sliders
    assert "eq=brightness=0.03:contrast=1.045:saturation=1.225" in vf
    assert "normalize=" in vf and "unsharp=5:5:1.1" in vf
    assert "textfile=/work/hook.txt" in vf and "y='h*0.3-text_h/2" in vf
    assert "enable='lt(t,2.5)'" in vf and "boxcolor=black@0.55" in vf
    assert "DejaVuSans-Bold" in vf and "fontsize=72" in vf
    af = cmd[cmd.index("-af") + 1]
    assert (
        af == "volume=0.8,highpass=f=80,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000"
    )
    for flag in ("-profile:v", "high", "aac", "+faststart", "yuv420p"):
        assert flag in cmd
    assert cmd[cmd.index("-r") + 1] == "30"


@pytest.mark.parametrize(
    ("style", "expect"),
    [
        ("box", "boxcolor=black@0.55"),
        ("pop", "boxcolor=0xffd60a@1"),
        ("outline", "bordercolor=0x111111@1"),
        ("shadow", "shadowcolor=black@0.8"),
        ("neon", "bordercolor=0xffd60a@0.3"),
        ("plain", "shadowcolor=black@0.45"),
    ],
)
def test_every_hook_style_draws_its_look(style: str, expect: str) -> None:
    edit = edit_with(
        hook={"on": True, "text": "Hi", "style": style, "color": "#ffd60a", "font": "marker"}
    )
    vf = ff.hook_filter(edit, "/work/h.txt") or ""
    assert expect in vf and "PermanentMarker-Regular.ttf" in vf


def test_hook_fonts_files_exist_and_sizes_scale() -> None:
    for file, _chars, _scale in ff.HOOK_FONTS.values():
        assert Path(file).exists(), file
    big = edit_with(hook={"on": True, "text": "x", "size": "l", "font": "tall"})
    assert f"fontsize={round(72 * 1.25 * 1.4)}" in (ff.hook_filter(big, "/work/h.txt") or "")


def test_long_hooks_wrap_to_three_lines_at_most() -> None:
    hook = edit_with(hook={"on": True, "text": "x", "size": "l", "font": "doodle"}).hook
    lines = ff.wrap_hook("word " * 60, hook).split("\n")
    assert len(lines) == 3 and all(len(line) <= ff.line_chars(hook) for line in lines)


def test_hook_colour_and_choices_are_checked() -> None:
    with pytest.raises(ValueError, match="color"):
        edit_with(hook={"on": True, "text": "x", "color": "red"})
    with pytest.raises(ValueError, match="font"):
        edit_with(hook={"on": True, "text": "x", "font": "comic-sans"})


@pytest.mark.parametrize("anim", ["none", "fade", "slide", "bounce"])
def test_hook_entry_animations_quote_their_expressions(anim: str) -> None:
    edit = edit_with(hook={"on": True, "text": "x", "anim": anim})
    vf = ff.hook_filter(edit, "/work/h.txt") or ""
    assert "alpha='" in vf and "y='" in vf


def test_natural_look_and_hook_off_add_no_filters() -> None:
    edit = edit_with(hook={"on": False, "text": "Hidden"})
    assert ff.color_filters(edit) == []
    cmd = ff.final_command("/work/parts.txt", edit, "/work/out.mp4", "/work/hook.txt")
    assert cmd[cmd.index("-vf") + 1] == "format=yuv420p"
    assert cmd[cmd.index("-af") + 1] == "aresample=48000"


def test_warm_and_cool_move_the_colour_balance_opposite_ways() -> None:
    warm = ff.color_filters(edit_with(look={"name": "warm", "strength": 100}))
    cool = ff.color_filters(edit_with(look={"name": "cool", "strength": 100}))
    assert any("colorbalance=rs=0.032" in f for f in warm)
    assert any("colorbalance=rs=-0.032" in f for f in cool)


def test_hook_text_is_wrapped_into_short_lines() -> None:
    assert ff.wrap_hook("Three things nobody tells you about cold brew coffee") == (
        "Three things nobody\ntells you about cold\nbrew coffee"
    )


def test_bad_edit_lists_are_refused() -> None:
    with pytest.raises(ValueError):
        Segment(id="s", clip_id="c", start=1, end=1.1)
    with pytest.raises(ValueError):
        Segment(id="s", clip_id="c", start=0, end=4, speed=3)
    assert EditList(segments=[Segment(id="s", clip_id="c", start=0, end=6, speed=2)]).length == 3


# ---------------- cutaways and timed text ----------------
def two_pieces(**kw: Any) -> EditList:
    """4 s of c1 at 1x, then 4 s of c1 at 2x (2 s): a 6 s reel."""
    return EditList.model_validate(
        {
            "segments": [
                {"id": "a", "clip_id": "c1", "start": 0, "end": 4},
                {"id": "b", "clip_id": "c1", "start": 6, "end": 10, "speed": 2},
            ],
            **kw,
        }
    )


def test_picture_plan_cuts_the_cutaway_into_the_main_video() -> None:
    edit = two_pieces(cutaways=[{"id": "x", "clip_id": "c2", "start": 1, "at": 3, "length": 2}])
    plan = picture_plan(edit)
    assert [(c.clip_id, c.start, c.end, c.speed, c.cutaway) for c in plan] == [
        ("c1", 0, 3, 1.0, False),
        ("c2", 1, 3, 1.0, True),  # over the end of piece a and the start of piece b
        ("c1", 8, 10, 2.0, False),  # piece b from 1 s in (2 s of clip at 2x)
    ]
    assert sum(c.length for c in plan) == pytest.approx(edit.length)


def test_cutaways_never_overlap_and_stay_inside_the_reel() -> None:
    edit = two_pieces(
        cutaways=[
            {"id": "late", "clip_id": "c2", "at": 5.9, "length": 1},  # 0.1 s left: dropped
            {"id": "b", "clip_id": "c2", "at": 1, "length": 2},  # starts when "a" ends
            {"id": "a", "clip_id": "c2", "at": 0, "length": 2},
        ]
    )
    windows = [(a, b, c.id) for a, b, c in cutaway_windows(edit)]
    assert windows == [(0, 2, "a"), (2, 3, "b")]
    assert sum(c.length for c in picture_plan(edit)) == pytest.approx(6)


def with_wipe(**kw: Any) -> EditList:
    """two_pieces, with piece b coming in with a wipe to the left."""
    edit = two_pieces(**kw)
    edit.segments[1] = edit.segments[1].model_copy(update={"transition": "wipe_left"})
    return edit


def test_a_wipe_plays_the_piece_before_on_past_its_cut() -> None:
    plan = picture_plan(with_wipe())
    assert [c.transition for c in plan] == ["none", "wipe_left"]
    b = plan[1]
    assert b.transition_seconds == pytest.approx(0.5)
    # Piece a ended 4 s into c1 (1x): its next half second is wiped away.
    assert b.tail == Cut("c1", 4, 4.5, 1.0)
    assert sum(c.length for c in plan) == pytest.approx(6)  # the reel keeps its length


def test_a_wipe_is_left_out_where_a_cutaway_covers_the_join() -> None:
    edit = with_wipe(cutaways=[{"id": "x", "clip_id": "c2", "at": 3, "length": 1.2}])
    assert all(c.transition == "none" and c.tail is None for c in picture_plan(edit))
    # Not on the first piece either: there is nothing before it.
    edit = two_pieces()
    edit.segments[0] = edit.segments[0].model_copy(update={"transition": "wipe_up"})
    assert all(c.transition == "none" for c in picture_plan(edit))


def test_the_wipe_is_made_with_xfade_from_the_piece_before() -> None:
    edit = with_wipe()
    b = picture_plan(edit)[1]
    assert b.tail is not None
    tail = ff.Piece(segment=b.tail, path="/w/a.mp4", info=info(duration=4.2, has_audio=False))
    piece = ff.Piece(segment=b, path="/w/b.mp4", info=info(has_audio=False), tail=tail)
    cmd = ff.segment_command(piece, edit, "/w/p.mkv")
    # The second input is clip a from 3.95 s (it ends at 4.2 s: the last frames are held).
    second = cmd.index("/w/a.mp4")
    assert cmd[second - 5 : second - 1] == ["-ss", "3.95", "-t", "0.5"]
    fx = cmd[cmd.index("-filter_complex") + 1]
    assert "tpad=stop_mode=clone:stop_duration=0.5,trim=duration=0.5" in fx
    assert fx.endswith("[a][b]xfade=transition=wipeleft:duration=0.5:offset=0[v]")
    assert cmd[cmd.index("-map") + 1] == "[v]" and "-vf" not in cmd
    # Silent clip: the silence is the third input now.
    assert cmd[cmd.index("-map", cmd.index("-map") + 1) + 1] == "2:a:0"


def test_zoom_in_and_zoom_out_graphs() -> None:
    zin = ff.transition_graph("zoom_in", 0.5, "TAIL", "MAIN")
    assert zin.endswith("[0:v]MAIN[b];[a][b]xfade=transition=zoomin:duration=0.5:offset=0[v]")
    # Zoom out: zoomin with the roles swapped, both reversed, then the rest of the piece.
    zout = ff.transition_graph("zoom_out", 0.5, "TAIL", "MAIN")
    assert "[0:v]MAIN,split[b0][b1];" in zout
    assert "[b0]trim=duration=0.5,setpts=PTS-STARTPTS,reverse,fps=30[bh];" in zout
    assert "[b1]trim=start=0.5,setpts=PTS-STARTPTS[br];" in zout
    assert "[bh][ar]xfade=transition=zoomin:duration=0.5:offset=0,reverse," in zout
    assert zout.endswith("[bt][br]concat=n=2:v=1:a=0,fps=30[v]")
    edit = two_pieces()
    edit.segments[1] = edit.segments[1].model_copy(update={"transition": "zoom_out"})
    assert picture_plan(edit)[1].transition == "zoom_out"


@pytest.mark.parametrize(
    ("kind", "xfade"),
    [
        ("dissolve", "fade"),
        ("fade_black", "fadeblack"),
        ("slide_left", "slideleft"),
        ("slide_right", "slideright"),
        ("slide_up", "slideup"),
        ("slide_down", "slidedown"),
    ],
)
def test_dissolve_fade_to_black_and_slides_are_xfades(kind: str, xfade: str) -> None:
    joined = ff.transition_graph(kind, 0.5, "TAIL", "MAIN")
    assert joined.endswith(f"[a][b]xfade=transition={xfade}:duration=0.5:offset=0[v]")
    edit = two_pieces()
    edit.segments[1] = edit.segments[1].model_copy(update={"transition": kind})
    assert picture_plan(edit)[1].transition == kind


def test_picture_and_sound_pieces_are_made_apart() -> None:
    cut = Cut("c2", 1, 3)
    video = ff.segment_command(
        ff.Piece(segment=cut, path="/w/b.mp4", info=info()), EditList(), "/w/p.mkv", 2, "video"
    )
    assert "-an" in video and "-vf" in video and "-af" not in video
    seg = Segment(id="s", clip_id="c1", start=2, end=6, speed=2)
    sound = ff.segment_command(
        ff.Piece(segment=seg, path="/w/a.mp4", info=info()), EditList(), "/w/s.wav", 2, "audio"
    )
    assert "-vn" in sound and "-vf" not in sound
    assert sound[sound.index("-af") + 1].startswith("atempo=2,")
    silent = ff.segment_command(
        ff.Piece(segment=seg, path="/w/a.mp4", info=info(has_audio=False)),
        EditList(),
        "/w/s.wav",
        2,
        "audio",
    )
    assert "anullsrc=r=48000:cl=stereo" in silent and "/w/a.mp4" not in silent
    assert silent[silent.index("-t") + 1] == "2"  # 4 s of clip at 2x


def test_final_command_joins_picture_and_sound_and_draws_timed_text() -> None:
    edit = two_pieces(
        texts=[
            {"id": "t1", "text": "03 Sahara Sands", "at": 1.5, "length": 2, "anim": "slide"},
            {"id": "t2", "text": "  ", "at": 4, "length": 1},  # blank: not drawn
        ]
    )
    cmd = ff.final_command(
        "/w/parts.txt",
        edit,
        "/w/out.mp4",
        None,
        audio_list="/w/sounds.txt",
        text_files=["/w/t1.txt", None],
    )
    assert cmd.count("concat") == 2 and "/w/sounds.txt" in cmd
    assert cmd[cmd.index("-map") + 1] == "0:v:0" and "1:a:0" in cmd
    vf = cmd[cmd.index("-vf") + 1]
    assert vf.count("drawtext") == 1 and "textfile=/w/t1.txt" in vf
    assert "enable='between(t,1.5,3.5)'" in vf and "pow(max(0,1-(t-1.5)/0.45),2)" in vf
    assert "y='h*0.75-" in vf  # timed text sits low by default


def test_saved_cutaways_must_use_an_uploaded_clip_and_fit_inside_it() -> None:
    clips = [{"id": "c1", "duration": 12.0}, {"id": "c2", "duration": 5.0}]
    fixed = reel_service.check_edit(
        two_pieces(cutaways=[{"id": "x", "clip_id": "c2", "start": 4, "at": 0, "length": 3}]),
        clips,
    )
    assert fixed.cutaways[0].length == 1  # only 1 s of c2 is left after 4 s
    with pytest.raises(AppError):
        reel_service.check_edit(
            two_pieces(cutaways=[{"id": "x", "clip_id": "gone", "at": 0}]), clips
        )
    with pytest.raises(AppError):
        reel_service.check_edit(
            two_pieces(cutaways=[{"id": "x", "clip_id": "c2", "start": 4.9, "at": 0}]), clips
        )


# ---------------- ffprobe ----------------
def test_probe_reads_rotation_hdr_and_audio() -> None:
    clip = parse(
        {
            "streams": [
                {
                    "codec_type": "video",
                    "codec_name": "hevc",
                    "width": 1920,
                    "height": 1080,
                    "duration": "14.2",
                    "avg_frame_rate": "30000/1001",
                    "color_transfer": "arib-std-b67",
                    "side_data_list": [{"rotation": -90}],
                },
                {"codec_type": "audio"},
            ],
            "format": {"duration": "14.2"},
        }
    )
    assert (clip.width, clip.height, clip.rotation) == (1080, 1920, 270)
    assert clip.hdr and clip.has_audio and clip.fps == 29.97
    with pytest.raises(VideoError, match="no video"):
        parse({"streams": [{"codec_type": "audio"}]})


# ---------------- the AI's JSON ----------------
CLIPS = [{"id": "c1", "duration": 10.0}, {"id": "c2", "duration": 5.0}]


def test_reading_the_ai_answer() -> None:
    out = reels_ai.parse_reel_ai(
        {
            "hooks": ["Wait for it", "wait for it", "  Best   brew in town ", "Third", "Fourth"],
            "hook": "Cold brew, done right",
            "body": "Slow-steeped for 18 hours.",
            "cta": "Visit us",
            "hashtags": ["#coldbrew", ""],
            "best_moments": [
                {"clip": 1, "start": 2, "end": 99, "why": "the pour"},  # end clamped to 10
                {"clip": 2, "start": 3, "end": 3.2, "why": "too short"},
                {"clip": 7, "start": 0, "end": 2, "why": "no such clip"},
            ],
            "cover": {"clip": 2, "time": 4},
            "has_speech": True,
            "sources_used": [1],
        },
        CLIPS,
    )
    assert out["hooks"] == ["Wait for it", "Best brew in town", "Third"]
    assert out["best_moments"] == [{"clip_id": "c1", "start": 2.0, "end": 10.0, "why": "the pour"}]
    assert out["cover"] == {"clip_id": "c2", "time": 4.0}
    assert out["caption"]["hashtags"] == ["#coldbrew"]
    assert "transcript" not in out


def test_an_empty_ai_answer_is_an_error() -> None:
    with pytest.raises(reels_ai.ReelAIError):
        reels_ai.parse_reel_ai({"hooks": [], "body": ""}, CLIPS)
    # A caption without hooks still gives one hook (its first line).
    assert reels_ai.parse_reel_ai({"hook": "Hello", "body": "x"}, CLIPS)["hooks"] == ["Hello"]


def test_timeline_time_follows_trims_order_and_speed() -> None:
    edit = EditList(
        segments=[
            Segment(id="a", clip_id="c2", start=0, end=4, speed=2),  # plays 2 s
            Segment(id="b", clip_id="c1", start=3, end=9),
        ]
    )
    assert jobs.timeline_time(edit, "c1", 5) == 4.0
    assert jobs.timeline_time(edit, "c2", 2) == 1.0
    assert jobs.timeline_time(edit, "c1", 1) is None  # trimmed away


# ---------------- uploads and their limits ----------------
@pytest.fixture
def fake_probe(monkeypatch: pytest.MonkeyPatch) -> dict[str, ClipInfo]:
    """ffprobe isn't run in tests: every upload "is" this clip."""
    state = {"clip": info(duration=20.0)}

    async def probe(_path: str) -> ClipInfo:
        return state["clip"]

    monkeypatch.setattr(reel_service, "probe", probe)
    return state


async def new_reel(client: AsyncClient, acct: Account) -> str:
    res = await client.post(
        f"{API}/reels",
        json={"brand_id": acct.brand_id, "title": "Morning pour"},
        headers=acct.headers,
    )
    assert res.status_code == 201, res.text
    return str(res.json()["id"])


async def upload(
    client: AsyncClient, acct: Account, reel: str, name: str = "pour.mp4", size: int = 1000
) -> httpx.Response:
    return await client.post(
        f"{API}/reels/{reel}/clips",
        files={"file": (name, b"\0" * size, "video/mp4")},
        headers=acct.headers,
    )


async def test_upload_flow(
    client: AsyncClient, alice: Account, fake_probe: dict[str, ClipInfo], fakes: FakePool
) -> None:
    reel = await new_reel(client, alice)
    res = await upload(client, alice, reel)
    assert res.status_code == 201, res.text
    clip = res.json()["clips"][0]
    assert clip["duration"] == 20.0 and clip["ready"] is False and clip["preview_url"] is None
    stored = [k for k in get_store().objects if k.startswith("reels/")]  # type: ignore[attr-defined]
    assert len(stored) == 1 and stored[0].endswith(".mp4")

    res = await client.post(f"{API}/reels/{reel}/start", headers=alice.headers)
    assert res.status_code == 202 and res.json()["status"] == "preparing"
    assert fakes.calls[-1][0] == "reel_prepare_job"
    # Once editing starts, no more clips.
    assert (await upload(client, alice, reel)).status_code == 409


async def test_upload_limits(
    client: AsyncClient,
    alice: Account,
    fake_probe: dict[str, ClipInfo],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.core.config import get_settings

    reel = await new_reel(client, alice)
    res = await upload(client, alice, reel, name="notes.pdf")
    assert res.status_code == 415 and "MP4 or MOV" in res.json()["error"]["message"]

    monkeypatch.setattr(get_settings(), "reel_max_upload_bytes", 1500)
    assert (await upload(client, alice, reel, size=1000)).status_code == 201
    res = await upload(client, alice, reel, size=1000)  # 2000 bytes together
    assert res.status_code == 413 and "All clips together" in res.json()["error"]["message"]

    monkeypatch.setattr(get_settings(), "reel_max_upload_bytes", 10_000)
    fake_probe["clip"] = info(duration=170.0)  # 20 s already + 170 s > 3 minutes
    res = await upload(client, alice, reel, size=10)
    assert res.status_code == 422
    assert "up to 3 min" in res.json()["error"]["message"]
    assert (
        len((await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()["clips"]) == 1
    )


async def test_other_workspaces_cant_see_a_reel(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    reel = await new_reel(client, alice)
    assert (await client.get(f"{API}/reels/{reel}", headers=bob.headers)).status_code == 404


# ---------------- editing, the reel limit and rendering ----------------
async def ready_reel(client: AsyncClient, acct: Account) -> str:
    """A reel whose previews are made (as the worker would leave it)."""
    reel = await new_reel(client, acct)
    clips = [
        {"id": "c1", "name": "a.mp4", "key": "k1", "size": 10, **info().as_dict(), "thumbs": 2},
        {"id": "c2", "name": "b.mp4", "key": "k2", "size": 10, **info(duration=6).as_dict()},
    ]
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.clips = [{**c, "preview_key": f"p-{c['id']}"} for c in clips]
        p.edit = jobs.default_edit(clips).model_dump(mode="json")
        p.status = "ready"
        await s.commit()
    return reel


async def test_saving_the_edit_list(client: AsyncClient, alice: Account) -> None:
    reel = await ready_reel(client, alice)
    edit = {
        "segments": [
            {"id": "x", "clip_id": "c2", "start": 1, "end": 50, "speed": 1.5},
            {"id": "y", "clip_id": "c1", "start": 0, "end": 4},
        ],
        "look": {"name": "film", "strength": 60},
        "hook": {"on": True, "text": "  New  menu  ", "y": 0.7},
    }
    res = await client.patch(f"{API}/reels/{reel}", json={"edit": edit}, headers=alice.headers)
    assert res.status_code == 200, res.text
    saved = res.json()["edit"]
    assert saved["segments"][0]["end"] == 6  # kept inside the clip
    assert saved["hook"]["text"] == "New menu"
    bad = {"segments": [{"id": "z", "clip_id": "nope", "start": 0, "end": 2}]}
    res = await client.patch(f"{API}/reels/{reel}", json={"edit": bad}, headers=alice.headers)
    assert res.status_code == 422 and "missing clip" in res.json()["error"]["message"]


async def test_create_reel_respects_the_monthly_limit(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    reel = await ready_reel(client, alice)
    res = await client.put(f"{API}/usage/reel-limit", json={"limit": 0}, headers=alice.headers)
    assert res.status_code == 200 and res.json()["reel_limit"] == 0
    res = await client.post(f"{API}/reels/{reel}/render", headers=alice.headers)
    assert (
        res.status_code == 409
        and "Monthly reel limit reached (0)" in res.json()["error"]["message"]
    )

    await client.put(f"{API}/usage/reel-limit", json={"limit": 20}, headers=alice.headers)
    res = await client.post(f"{API}/reels/{reel}/render", headers=alice.headers)
    assert res.status_code == 202 and res.json()["render_status"] == "queued"
    assert fakes.calls[-1][0] == "reel_render_job"
    # Pressing it again while it is being made does nothing twice.
    assert (
        await client.post(f"{API}/reels/{reel}/render", headers=alice.headers)
    ).status_code == 409
    usage = (await client.get(f"{API}/usage", headers=alice.headers)).json()
    assert usage["reels_made"] == 0  # it counts once it is made


async def test_a_reel_must_be_long_enough(client: AsyncClient, alice: Account) -> None:
    reel = await ready_reel(client, alice)
    short = {"segments": [{"id": "x", "clip_id": "c1", "start": 0, "end": 2}]}
    await client.patch(f"{API}/reels/{reel}", json={"edit": short}, headers=alice.headers)
    res = await client.post(f"{API}/reels/{reel}/render", headers=alice.headers)
    assert res.status_code == 422 and "at least 3 seconds" in res.json()["error"]["message"]


# ---------------- AI step ----------------
async def test_ai_suggestions_fill_the_hook_and_cover(client: AsyncClient, alice: Account) -> None:
    reel = await ready_reel(client, alice)
    store = get_store()
    await store.put("p-c1", b"video", "video/mp4")
    await store.put("p-c2", b"video", "video/mp4")
    fake = reels_ai.FakeVideoAI(
        {
            "title": "Morning pour",
            "hooks": ["Wait for the pour", "Cold brew, 18 hours", "Our slowest coffee"],
            "hook": "Cold brew, done right",
            "body": "Slow-steeped at Bluefinch Coffee.",
            "cta": "Come taste it",
            "hashtags": ["#coldbrew"],
            "best_moments": [{"clip": 2, "start": 1, "end": 4, "why": "the pour"}],
            "cover": {"clip": 2, "time": 2},
            "has_speech": False,
        }
    )
    reels_ai.set_video_ai(fake)
    try:
        assert await jobs.run_ai(uuid.UUID(reel)) == "done"
    finally:
        reels_ai.set_video_ai(None)
    assert fake.calls[0]["videos"] == 2
    assert "Never write out what people say" in fake.calls[0]["user"]
    # The video is the subject; the brand only gives the voice.
    assert "THE VIDEO IS THE SUBJECT" in fake.calls[0]["user"]
    assert reels_ai.REEL_SCHEMA["propertyOrdering"][0] == "seen"
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert data["ai_status"] == "done"
    assert data["edit"]["hook"]["text"] == "Wait for the pour"
    assert data["edit"]["cover_time"] == 14.0  # clip 1 plays 12 s, then 2 s into clip 2
    assert data["ai"]["best_moments"][0]["clip_id"] == "c2"
    async with get_sessionmaker()() as s:
        call = await s.scalar(select(LLMCall).where(LLMCall.purpose == "reel_analyse"))
        assert call is not None and call.tokens_in == 1000 and float(call.cost_usd) > 0


async def test_ai_failure_is_shown_in_plain_words(client: AsyncClient, alice: Account) -> None:
    reel = await ready_reel(client, alice)
    store = get_store()
    await store.put("p-c1", b"v", "video/mp4")
    await store.put("p-c2", b"v", "video/mp4")
    reels_ai.set_video_ai(reels_ai.FakeVideoAI(error="LLM API error 503: overloaded"))
    try:
        assert await jobs.run_ai(uuid.UUID(reel)) == "failed"
    finally:
        reels_ai.set_video_ai(None)
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert data["ai_status"] == "failed"
    assert data["ai_error"].startswith("The AI couldn't look at the video right now")


# ---------------- the finished reel in the content flow ----------------
async def made_reel(
    client: AsyncClient, acct: Account, *, with_text: bool = True
) -> tuple[str, str]:
    """A reel the worker has finished: its content item exists."""
    reel = await ready_reel(client, acct)
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.ai = (
            {"caption": {"hook": "Cold brew", "body": "Slow-steeped.", "hashtags": ["#brew"]}}
            if with_text
            else {}
        )
        p.output_key, p.cover_key = "reels/out.mp4", "reels/cover.jpg"
        p.output_meta = {"version": 1, "duration": 14.0, "cover_time": 2.0}
        p.first_rendered_at = p.rendered_at = datetime.now(UTC)
        p.render_status = "done"
        await jobs.attach_to_content(s, p, uuid.UUID(acct.user_id))
        await s.commit()
        return reel, str(p.content_id)


async def test_a_made_reel_goes_through_review_and_scheduling(
    client: AsyncClient, alice: Account
) -> None:
    reel, cid = await made_reel(client, alice)
    item = (await client.get(f"{API}/content/{cid}", headers=alice.headers)).json()
    assert item["format"] == "reel" and item["status"] == "draft"
    assert item["reel"]["video_url"].startswith(f"/api/v1/media/reels/{reel}/output-1?")
    assert item["current"]["hashtags"] == ["#brew"]
    for action in ("submit", "approve"):
        res = await client.post(f"{API}/content/{cid}/{action}", headers=alice.headers)
        assert res.status_code == 200, res.text
    async with get_sessionmaker()() as s:
        row = await s.get(ContentAsset, uuid.UUID(cid))
        assert row is not None
        row.scheduled_at = datetime.now(UTC) + timedelta(days=1)
        await s.commit()
    res = await client.post(f"{API}/content/{cid}/schedule", headers=alice.headers)
    assert res.status_code == 200 and res.json()["status"] == "scheduled"
    usage = (await client.get(f"{API}/usage", headers=alice.headers)).json()
    assert usage["reels_made"] == 1

    # A new video for a scheduled reel sends it back to review.
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, uuid.UUID(reel))
        assert p is not None
        p.output_meta = {**p.output_meta, "version": 2}
        await jobs.attach_to_content(s, p, None)
        await s.commit()
    item = (await client.get(f"{API}/content/{cid}", headers=alice.headers)).json()
    assert item["status"] == "in_review" and item["reel"]["version"] == 2


async def test_a_reel_without_its_video_cant_be_scheduled(
    client: AsyncClient, alice: Account
) -> None:
    _, cid = await made_reel(client, alice)
    async with get_sessionmaker()() as s:
        row = await s.get(ContentAsset, uuid.UUID(cid))
        assert row is not None
        row.brief = {}
        row.status = "approved"
        row.scheduled_at = datetime.now(UTC) + timedelta(days=1)
        await s.commit()
    res = await client.post(f"{API}/content/{cid}/schedule", headers=alice.headers)
    assert res.status_code == 409 and "no video yet" in res.json()["error"]["message"]
    res = await client.post(f"{API}/content/{cid}/images/regenerate", headers=alice.headers)
    assert res.status_code == 409


async def test_reel_files_are_served_in_parts(client: AsyncClient, alice: Account) -> None:
    _reel, cid = await made_reel(client, alice)
    await get_store().put("reels/out.mp4", bytes(range(200)), "video/mp4")
    url = (await client.get(f"{API}/content/{cid}", headers=alice.headers)).json()["reel"][
        "video_url"
    ]
    res = await client.get(url, headers={"Range": "bytes=10-19"})
    assert res.status_code == 206 and res.content == bytes(range(10, 20))
    assert res.headers["content-range"] == "bytes 10-19/200"
    whole = await client.get(url)
    assert whole.status_code == 200 and len(whole.content) == 200
    assert (await client.get(url.replace("sig=", "sig=0"))).status_code == 403


async def test_raw_uploads_are_cleared_a_week_after_posting(
    client: AsyncClient, alice: Account
) -> None:
    reel, cid = await made_reel(client, alice)
    store = get_store()
    for k in ("k1", "k2", "p-c1", "reels/out.mp4"):
        await store.put(k, b"x", "video/mp4")
    async with get_sessionmaker()() as s:
        row = await s.get(ContentAsset, uuid.UUID(cid))
        assert row is not None
        row.status, row.published_at = "published", datetime.now(UTC) - timedelta(days=3)
        await s.commit()
    assert await jobs.purge_raw() == 0  # not a week yet
    assert await jobs.purge_raw(datetime.now(UTC) + timedelta(days=5)) == 1
    objects = store.objects  # type: ignore[attr-defined]
    assert "k1" not in objects and "p-c1" not in objects and "reels/out.mp4" in objects
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    assert data["raw_deleted"] is True and data["clips"][0]["preview_url"] is None


# ---------------- posting a reel to (fake) Instagram ----------------
async def test_publishing_a_reel_uses_reels_and_waits_until_finished(
    client: AsyncClient,
    alice: Account,
    graph: Any,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(instagram, "REEL_POLL_S", 0)
    _, cid = await made_reel(client, alice)
    async with get_sessionmaker()() as s:
        item = await s.get(ContentAsset, uuid.UUID(cid))
        assert item is not None
    res = await instagram.publish("1784", "SUAT-123", item)
    assert res.external_id == "media-9"
    _method, _path, params = next(c for c in graph.calls if c[1] == "/1784/media")
    assert params["media_type"] == "REELS" and params["share_to_feed"] == "true"
    assert params["video_url"].startswith("https://cf-test.ngrok-free.dev/api/v1/media/reels/")
    assert params["thumb_offset"] == "2000" and "image_url" not in params
    assert any(c[1].startswith("/cont-") for c in graph.calls)  # waited for FINISHED


async def test_publishing_a_reel_without_a_public_address_says_so(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "public_base_url", "")
    _, cid = await made_reel(client, alice)
    async with get_sessionmaker()() as s:
        item = await s.get(ContentAsset, uuid.UUID(cid))
        assert item is not None
    with pytest.raises(PublishError, match="public web address"):
        await instagram.publish("1784", "token", item)


async def test_gemini_upload_sends_the_video_with_an_async_client(tmp_path: Path) -> None:
    """The real Gemini client uploads the preview copy (no network: a mock transport)."""
    from app.ai.reels import GeminiVideoAI, VideoInput

    video = tmp_path / "clip.mp4"
    video.write_bytes(b"\x00" * 3000)
    got: list[bytes] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.headers.get("X-Goog-Upload-Command") == "start":
            return httpx.Response(200, headers={"x-goog-upload-url": "https://upload.test/u1"})
        got.append(request.content)
        return httpx.Response(
            200, json={"file": {"name": "files/1", "uri": "u", "state": "ACTIVE"}}
        )

    ai = GeminiVideoAI(api_key="test-key", model="m")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
        file = await ai._upload(c, VideoInput(path=str(video), mime="video/mp4", label="clip"))
    assert file["state"] == "ACTIVE"
    assert got == [b"\x00" * 3000]


LATE_AI = {
    "title": "Morning pour",
    "hooks": ["Wait for the pour"],
    "hook": "Cold brew, done right",
    "body": "Slow-steeped at Bluefinch Coffee.",
    "cta": "Come taste it",
    "hashtags": ["#coldbrew"],
    "best_moments": [],
    "has_speech": False,
}


async def run_late_ai(reel: str) -> None:
    store = get_store()
    await store.put("p-c1", b"v", "video/mp4")
    await store.put("p-c2", b"v", "video/mp4")
    reels_ai.set_video_ai(reels_ai.FakeVideoAI(LATE_AI))
    try:
        assert await jobs.run_ai(uuid.UUID(reel)) == "done"
    finally:
        reels_ai.set_video_ai(None)


async def test_ai_finishing_late_fills_the_empty_post(client: AsyncClient, alice: Account) -> None:
    """The reel was made while the AI had failed: its post had no text until the AI ran."""
    reel, cid = await made_reel(client, alice, with_text=False)
    item = (await client.get(f"{API}/content/{cid}", headers=alice.headers)).json()
    assert item["current"]["body"] == ""
    await run_late_ai(reel)
    item = (await client.get(f"{API}/content/{cid}", headers=alice.headers)).json()
    assert item["current"]["hook"] == "Cold brew, done right"
    assert item["current"]["body"] == "Slow-steeped at Bluefinch Coffee."
    assert item["current"]["hashtags"] == ["#coldbrew"]
    assert item["status"] == "draft"
    async with get_sessionmaker()() as s:
        versions = (
            await s.scalars(
                select(ContentVersion.version).where(ContentVersion.content_id == uuid.UUID(cid))
            )
        ).all()
    assert sorted(versions) == [1, 2]


async def test_ai_finishing_late_never_overwrites_written_text(
    client: AsyncClient, alice: Account
) -> None:
    reel, cid = await made_reel(client, alice)  # the post already has text
    await run_late_ai(reel)
    item = (await client.get(f"{API}/content/{cid}", headers=alice.headers)).json()
    assert item["current"]["hook"] == "Cold brew"


async def test_a_reel_can_skip_the_brand_documents(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Switched off, the AI writes from the brand profile only: no files are searched."""
    searched: list[str] = []

    async def fake_retrieve(*_a: Any, **kw: Any) -> list[Any]:
        searched.append(kw["query"])
        return []

    monkeypatch.setattr(reels_ai, "retrieve", fake_retrieve)
    reel = await ready_reel(client, alice)
    assert (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()[
        "use_documents"
    ] is True
    await run_late_ai(reel)
    assert len(searched) == 1

    res = await client.patch(
        f"{API}/reels/{reel}", json={"use_documents": False}, headers=alice.headers
    )
    assert res.status_code == 200 and res.json()["use_documents"] is False
    await run_late_ai(reel)
    assert len(searched) == 1  # not searched again

    res = await client.post(
        f"{API}/reels",
        json={"brand_id": alice.brand_id, "use_documents": False},
        headers=alice.headers,
    )
    assert res.json()["use_documents"] is False


async def reel_text_for(
    client: AsyncClient, alice: Account, *, use_documents: bool
) -> tuple[dict[str, Any], list[str]]:
    """Run the AI for a reel of "Bluefinch Coffee"; the AI's calls and the hashtags kept."""
    async with get_sessionmaker()() as s:
        brand = await s.get(Brand, uuid.UUID(alice.brand_id))
        assert brand is not None
        brand.name, brand.website = "Bluefinch Coffee", "https://www.bluefinchcafe.test/menu"
        brand.description = "Speciality coffee roaster with three cafes"
        await s.commit()
    reel = await ready_reel(client, alice)
    await client.patch(
        f"{API}/reels/{reel}", json={"use_documents": use_documents}, headers=alice.headers
    )
    store = get_store()
    await store.put("p-c1", b"v", "video/mp4")
    await store.put("p-c2", b"v", "video/mp4")
    tags = ["#BluefinchCoffee", "#bluefinch_coffee_love", "#BlueFinchCafe", "#coldbrew"]
    fake = reels_ai.FakeVideoAI({**LATE_AI, "hashtags": tags})
    reels_ai.set_video_ai(fake)
    try:
        assert await jobs.run_ai(uuid.UUID(reel)) == "done"
    finally:
        reels_ai.set_video_ai(None)
    data = (await client.get(f"{API}/reels/{reel}", headers=alice.headers)).json()
    return fake.calls[0], data["ai"]["caption"]["hashtags"]


async def test_documents_on_writes_in_the_brand_voice_with_its_hashtags(
    client: AsyncClient, alice: Account
) -> None:
    call, hashtags = await reel_text_for(client, alice, use_documents=True)
    assert "Bluefinch Coffee" in call["system"]
    assert "Speciality coffee roaster" in call["system"]
    assert "THE VIDEO IS THE SUBJECT" in call["user"]
    assert "in the brand's voice" in call["user"]
    assert "brand's own hashtags as the hashtag policy says" in call["user"]
    assert hashtags == ["#BluefinchCoffee", "#bluefinch_coffee_love", "#BlueFinchCafe", "#coldbrew"]


async def test_documents_off_writes_a_general_post_without_brand_hashtags(
    client: AsyncClient, alice: Account
) -> None:
    call, hashtags = await reel_text_for(client, alice, use_documents=False)
    assert "Bluefinch Coffee" not in call["system"]
    assert "Speciality coffee roaster" not in call["system"]
    assert "No brand's voice" in call["system"]
    assert "general Instagram post" in call["user"]
    assert "no brand, business or product hashtags" in call["user"]
    assert "brand's voice" not in call["user"].replace("No brand's voice", "")
    assert hashtags == ["#coldbrew"]  # made from the brand's name or web address: dropped


def test_hashtag_count_follows_the_brand_checks() -> None:
    assert reels_ai.hashtag_count("3-5 incl. #BluefinchCoffee") == "3-5"
    assert reels_ai.hashtag_count("max 4") == "1-4"
    assert reels_ai.hashtag_count("") == "3-5"
