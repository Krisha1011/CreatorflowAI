"""Phase 7: brand images (logo, product photos), automatic post images, regenerate,
limits, and the image rule for scheduling."""

import io
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from PIL import Image

from app.ai.agents.runner import run_workflow
from app.ai.images import compose
from app.ai.images.creative import illustrate
from app.ai.images.provider import FakeImageModel, set_image_model
from app.core.storage import MemoryStore, get_store
from app.modules.workspaces.models import Role
from tests.conftest import Account, FakePool
from tests.test_brands import add_member, as_member
from tests.test_content import GOOD, SeqLLM, generate
from tests.test_publishing import slot
from tests.test_revisions import revise, sent_back

API = "/api/v1"


def png(size: tuple[int, int] = (300, 300), alpha: bool = True) -> bytes:
    img = Image.new(
        "RGBA" if alpha else "RGB", size, (120, 60, 90, 255) if alpha else (120, 60, 90)
    )
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def jpeg_with_gps() -> bytes:
    img = Image.new("RGB", (640, 480), (200, 180, 150))
    exif = Image.Exif()
    exif[0x8825] = {1: "N", 2: (23.0, 1.0, 0.0)}  # GPSInfo
    buf = io.BytesIO()
    img.save(buf, "JPEG", exif=exif)
    return buf.getvalue()


async def upload(
    client: AsyncClient, acct: Account, kind: str, data: bytes, name: str = "", headers: Any = None
) -> Any:
    return await client.post(
        f"{API}/brands/{acct.brand_id}/assets",
        files={"file": ("photo.png", data, "image/png")},
        data={"kind": kind, "name": name},
        headers=headers or acct.headers,
    )


def model() -> FakeImageModel:
    m = FakeImageModel()
    set_image_model(m)
    return m


# ---------- brand assets ----------
async def test_owner_uploads_a_logo_and_named_product_photos(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    res = await upload(client, alice, "logo", png())
    assert res.status_code == 201, res.text
    logo = res.json()
    assert (logo["kind"], logo["mime_type"]) == ("logo", "image/png")  # transparency kept
    again = (await upload(client, alice, "logo", png((200, 200)))).json()
    bad = await upload(client, alice, "product", png())
    assert bad.status_code == 422  # a product photo needs its name
    product = (await upload(client, alice, "product", png(alpha=False), "Jasmine Courtyard")).json()
    items = (
        await client.get(f"{API}/brands/{alice.brand_id}/assets", headers=alice.headers)
    ).json()["items"]
    assert {(a["kind"], a["name"]) for a in items} == {
        ("logo", "Logo"),
        ("product", "Jasmine Courtyard"),
    }
    assert logo["id"] not in {a["id"] for a in items} and again["id"] in {a["id"] for a in items}

    # Editors read them (the Studio lists products) but only the owner changes them.
    await add_member(alice, bob, Role.editor)
    editor = as_member(bob, alice)
    listed = await client.get(f"{API}/brands/{alice.brand_id}/assets", headers=editor)
    assert listed.status_code == 200 and len(listed.json()["items"]) == 2
    assert (await upload(client, alice, "logo", png(), headers=editor)).status_code == 403
    res = await client.delete(f"{API}/brand-assets/{product['id']}", headers=editor)
    assert res.status_code == 403
    res = await client.patch(
        f"{API}/brand-assets/{product['id']}", json={"name": "Jasmine jar"}, headers=alice.headers
    )
    assert res.json()["name"] == "Jasmine jar"
    assert (
        await client.delete(f"{API}/brand-assets/{product['id']}", headers=alice.headers)
    ).status_code == 204


async def test_a_brand_has_a_product_limit(
    client: AsyncClient, alice: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.modules.media import service as media

    assert media.MAX_PRODUCTS == 300
    monkeypatch.setattr(media, "MAX_PRODUCTS", 2)
    for name in ("Kit A", "Kit B"):
        assert (await upload(client, alice, "product", png(alpha=False), name)).status_code == 201
    res = await upload(client, alice, "product", png(alpha=False), "Kit C")
    assert res.status_code == 409 and "up to 2 product photos" in res.json()["error"]["message"]
    # The logo doesn't count as a product.
    assert (await upload(client, alice, "logo", png())).status_code == 201


async def test_uploads_are_checked_and_cleaned(client: AsyncClient, alice: Account) -> None:
    res = await upload(client, alice, "product", b"not an image at all", "Jar")
    assert res.status_code == 415
    asset = (await upload(client, alice, "product", jpeg_with_gps(), "Jar")).json()
    store = get_store()
    assert isinstance(store, MemoryStore)
    [key] = [k for k in store.objects if k.endswith(f"{asset['id']}.jpg")]
    assert not Image.open(io.BytesIO(store.objects[key])).getexif()  # GPS gone


async def test_signed_links_serve_images_and_refuse_tampering(
    client: AsyncClient, alice: Account
) -> None:
    asset = (await upload(client, alice, "logo", png())).json()
    ok = await client.get(asset["url"])  # no login header: the signature is the proof
    assert ok.status_code == 200 and ok.headers["content-type"] == "image/png"
    assert (await client.get(asset["thumb_url"])).status_code == 200
    forged = asset["url"].replace("sig=", "sig=0")
    assert (await client.get(forged)).status_code == 403


async def test_brand_look_is_saved_with_the_brand(client: AsyncClient, alice: Account) -> None:
    url = f"{API}/brands/{alice.brand_id}"
    visual = {
        "colors": ["#C2477A", "#F4C7D4"],
        "logo_position": "top-right",
        "logo_size": 18,
        "handle": "@emberwick",
    }
    res = await client.put(url, json={"visual": visual}, headers=alice.headers)
    assert res.status_code == 200
    got = res.json()["visual"]
    assert (got["colors"], got["logo_position"], got["font"]) == (
        ["#C2477A", "#F4C7D4"],
        "top-right",
        "Aileron",
    )
    bad = await client.put(url, json={"visual": {"colors": ["pink"]}}, headers=alice.headers)
    assert bad.status_code == 422


# ---------- automatic images ----------
async def test_a_studio_post_gets_its_product_scene_with_the_logo(
    client: AsyncClient, alice: Account
) -> None:
    await upload(client, alice, "logo", png())
    product = (await upload(client, alice, "product", png(alpha=False), "Jasmine Courtyard")).json()
    m = model()
    item = await generate(client, alice, SeqLLM(GOOD))
    [call] = m.calls
    assert call["reference"] is True and call["aspect"] == "4:5"
    assert "Jasmine Courtyard" in call["prompt"] and "Amber jar on linen" in call["prompt"]
    assert "no text" in call["prompt"].lower() or "not put any text" in call["prompt"]
    [image] = item["images"]
    assert image["product_id"] == product["id"] and image["source"] == "ai_generated"
    served = await client.get(image["url"])
    assert served.status_code == 200
    assert Image.open(io.BytesIO(served.content)).size == (1080, 1350)
    assert item["image_error"] is None


async def test_the_product_picked_in_the_studio_wins(client: AsyncClient, alice: Account) -> None:
    await upload(client, alice, "product", png(alpha=False), "Jasmine Courtyard")
    other = (await upload(client, alice, "product", png(alpha=False), "Cedar Night")).json()
    model()
    # The brief names Jasmine Courtyard, but the editor picked Cedar Night.
    item = await generate(client, alice, SeqLLM(GOOD), product_id=other["id"])
    assert item["images"][0]["product_id"] == other["id"]


async def test_without_a_matching_photo_the_image_follows_the_request(
    client: AsyncClient, alice: Account
) -> None:
    # The brand's only photo is a candle; this post is about something else.
    await upload(client, alice, "product", png(alpha=False), "Jasmine Courtyard")
    m = model()
    draft = {
        **GOOD,
        "hook": "Gift sets are back.",
        "body": "A wooden gift box with three tealights.",
        "visual_brief": "A wooden gift box holding three tealights on a linen cloth.",
    }
    request = "Announce our new wooden gift box with three tealights for Christmas"
    item = await generate(client, alice, SeqLLM(draft), brief=request)
    [call] = m.calls
    assert call["reference"] is False  # the candle photo is not reused
    assert request in call["prompt"] and "wooden gift box holding three" in call["prompt"]
    assert "no photo of the item" in call["prompt"]
    assert item["images"][0]["product_id"] is None


async def test_a_carousel_gets_one_image_per_slide(client: AsyncClient, alice: Account) -> None:
    await upload(client, alice, "product", png(alpha=False), "Jasmine Courtyard")
    slides = [
        {
            "heading": f"Tip {i}",
            "text": "Trim the wick to 5 mm.",
            "visual_note": "Close-up of a wick",
        }
        for i in range(4)
    ]
    m = model()
    item = await generate(
        client, alice, SeqLLM({**GOOD, "slides": slides}), format="carousel_outline"
    )
    assert [i["slot"] for i in item["images"]] == [0, 1, 2, 3]
    # Only the cover is built around the product photo; the rest are backgrounds.
    assert [c["reference"] for c in m.calls].count(True) == 1
    assert all("text will be placed" in c["prompt"] for c in m.calls if not c["reference"])


async def test_linkedin_posts_are_square(client: AsyncClient, alice: Account) -> None:
    m = model()
    item = await generate(
        client,
        alice,
        SeqLLM({**GOOD, "body": "x " * 80}),
        format="linkedin_post",
        platform="linkedin",
    )
    assert m.calls[0]["aspect"] == "1:1"
    assert (item["images"][0]["width"], item["images"][0]["height"]) == (1080, 1080)


async def test_problems_never_break_the_post(client: AsyncClient, alice: Account) -> None:
    set_image_model(FakeImageModel(error="The image model returned no image (reason: SAFETY)"))
    item = await generate(client, alice, SeqLLM(GOOD))
    assert item["images"] == [] and "couldn't be made" in item["image_error"]
    m = model()
    blocked = await generate(
        client, alice, SeqLLM({**GOOD, "visual_brief": "Mickey Mouse lighting a candle"})
    )
    assert blocked["image_error"] == "Images can't show “Mickey Mouse”" and m.calls == []


async def test_the_monthly_image_limit(client: AsyncClient, alice: Account, bob: Account) -> None:
    await add_member(alice, bob, Role.editor)
    url = f"{API}/usage/image-limit"
    assert (
        await client.put(url, json={"limit": 0}, headers=as_member(bob, alice))
    ).status_code == 403
    usage = (await client.put(url, json={"limit": 1}, headers=alice.headers)).json()
    assert (usage["image_limit"], usage["images_generated"]) == (1, 0)
    model()
    first = await generate(client, alice, SeqLLM(GOOD))
    second = await generate(client, alice, SeqLLM(GOOD))
    assert len(first["images"]) == 1 and second["images"] == []
    assert second["image_error"].startswith("Monthly image limit reached (1)")
    usage = (await client.get(f"{API}/usage", headers=alice.headers)).json()
    assert (usage["images_generated"], usage["llm_calls"]) == (1, 2)  # text calls apart


# ---------- regenerate, review, scheduling ----------
async def test_regenerate_makes_new_images_in_the_background(
    client: AsyncClient, alice: Account, bob: Account, fakes: FakePool
) -> None:
    model()
    item = await generate(client, alice, SeqLLM(GOOD))
    old = item["images"][0]
    url = f"{API}/content/{item['id']}/images/regenerate"
    res = await client.post(url, headers=alice.headers)
    assert res.status_code == 202 and res.json()["image_pending"] is True
    assert fakes.calls[-1][:2] == ("illustrate_job", (item["id"], None, None, "new"))
    again = await client.post(url, headers=alice.headers)
    assert again.status_code == 409  # one at a time

    await illustrate(uuid.UUID(item["id"]), slot=None, node="regenerate")  # the worker job
    fresh = (await client.get(f"{API}/content/{item['id']}", headers=alice.headers)).json()
    image = fresh["images"][0]
    assert fresh["image_pending"] is False and image["id"] != old["id"]
    # The replaced image is kept as an earlier version and can still be opened.
    assert [p["id"] for p in image["previous"]] == [old["id"]]
    assert (await client.get(image["previous"][0]["url"])).status_code == 200

    await add_member(alice, bob, Role.reviewer)
    assert (await client.post(url, headers=as_member(bob, alice))).status_code == 403


async def test_regenerate_follows_the_teams_notes(
    client: AsyncClient, alice: Account, fakes: FakePool
) -> None:
    m = model()
    item = await generate(client, alice, SeqLLM(GOOD))
    url = f"{API}/content/{item['id']}/images/regenerate"
    notes = "Darker  background, add   marigold flowers"
    res = await client.post(url, json={"feedback": notes}, headers=alice.headers)
    assert res.status_code == 202
    tidy = "Darker background, add marigold flowers"
    assert fakes.calls[-1][1] == (item["id"], None, tidy, "new")

    await illustrate(uuid.UUID(item["id"]), node="regenerate", feedback=tidy, mode="new")
    call = m.calls[-1]
    assert f"\u201c{tidy}\u201d" in call["prompt"] and "Amber jar on linen" in call["prompt"]
    assert call["prompt"].rstrip().endswith("uncluttered.")  # the safety rules stay last
    fresh = (await client.get(f"{API}/content/{item['id']}", headers=alice.headers)).json()
    assert fresh["images"][0]["feedback"] == tidy


async def test_change_this_image_edits_the_current_picture(
    client: AsyncClient, alice: Account
) -> None:
    await upload(client, alice, "logo", png())
    m = model()
    item = await generate(client, alice, SeqLLM(GOOD))
    url = f"{API}/content/{item['id']}/images/regenerate"
    # "Change this image" needs notes.
    res = await client.post(url, json={"mode": "edit"}, headers=alice.headers)
    assert res.status_code == 422

    notes = "Make the jar a little bigger"
    res = await client.post(url, json={"mode": "edit", "feedback": notes}, headers=alice.headers)
    assert res.status_code == 202
    await illustrate(uuid.UUID(item["id"]), node="regenerate", feedback=notes, mode="edit")
    call = m.calls[-1]
    assert call["reference"] is True and call["prompt"].startswith("Edit the attached")
    assert notes in call["prompt"] and "remove it" not in call["prompt"]  # sent without logo
    fresh = (await client.get(f"{API}/content/{item['id']}", headers=alice.headers)).json()
    assert fresh["images"][0]["previous"][0]["id"] == item["images"][0]["id"]


async def test_notes_are_checked_and_edit_needs_an_image(
    client: AsyncClient, alice: Account
) -> None:
    set_image_model(FakeImageModel(error="no image"))
    item = await generate(client, alice, SeqLLM(GOOD))
    assert item["images"] == []
    url = f"{API}/content/{item['id']}/images/regenerate"
    res = await client.post(
        url, json={"mode": "edit", "feedback": "brighter"}, headers=alice.headers
    )
    assert res.status_code == 409 and res.json()["error"]["code"] == "no_image"
    res = await client.post(
        url, json={"feedback": "Add Mickey Mouse next to the jar"}, headers=alice.headers
    )
    assert res.status_code == 422 and res.json()["error"]["code"] == "blocked_request"
    too_long = {"feedback": "x" * 301}
    assert (await client.post(url, json=too_long, headers=alice.headers)).status_code == 422


async def _drop_clean_copies(content_id: str) -> None:
    """Make the post look like one whose images were made before clean copies existed."""
    from app.core.db import get_sessionmaker
    from app.modules.content.models import ContentAsset

    async with get_sessionmaker()() as s:
        asset = await s.get(ContentAsset, uuid.UUID(content_id))
        assert asset is not None
        asset.images = [{k: v for k, v in i.items() if k != "raw_key"} for i in asset.images]
        await s.commit()


async def test_older_images_are_never_sent_to_have_their_logo_removed(
    client: AsyncClient, alice: Account
) -> None:
    await upload(client, alice, "logo", png())
    m = model()
    item = await generate(client, alice, SeqLLM(GOOD))
    assert item["images"][0]["editable"] is True
    await _drop_clean_copies(item["id"])
    old = (await client.get(f"{API}/content/{item['id']}", headers=alice.headers)).json()
    assert old["images"][0]["editable"] is False and "raw_key" not in old["images"][0]

    url = f"{API}/content/{item['id']}/images/regenerate"
    res = await client.post(
        url, json={"mode": "edit", "feedback": "add a cake"}, headers=alice.headers
    )
    assert res.status_code == 409 and res.json()["error"]["code"] == "not_editable"

    # Even if an edit job arrives for such an image, it becomes a new scene with the notes.
    await illustrate(uuid.UUID(item["id"]), node="regenerate", feedback="add a cake", mode="edit")
    call = m.calls[-1]
    assert call["prompt"].startswith("A social media photo") and "add a cake" in call["prompt"]
    assert "remove" not in call["prompt"].lower()


async def test_a_safety_refusal_says_what_to_do(client: AsyncClient, alice: Account) -> None:
    model()
    item = await generate(client, alice, SeqLLM(GOOD))
    set_image_model(
        FakeImageModel(error="The image model returned no image (reason: IMAGE_SAFETY)")
    )
    out = await illustrate(uuid.UUID(item["id"]), node="regenerate", feedback="add a cake")
    assert out.error and "safety filter refused it" in out.error
    assert "different wording" in out.error and "IMAGE_SAFETY" not in out.error


async def test_earlier_images_can_be_brought_back(
    client: AsyncClient, alice: Account, bob: Account
) -> None:
    model()
    item = await generate(client, alice, SeqLLM(GOOD))
    first = item["images"][0]["id"]
    cid = uuid.UUID(item["id"])
    for _ in range(3):
        await illustrate(cid, node="regenerate")
    now = (await client.get(f"{API}/content/{item['id']}", headers=alice.headers)).json()
    image = now["images"][0]
    assert len(image["previous"]) == 2  # only the last two are kept
    store = get_store()
    assert isinstance(store, MemoryStore)
    assert not any(first in k for k in store.objects)  # older files are removed

    base = f"{API}/content/{item['id']}"
    await client.post(f"{base}/submit", headers=alice.headers)
    await client.post(f"{base}/approve", headers=alice.headers)
    back = image["previous"][1]["id"]
    await add_member(alice, bob, Role.reviewer)
    forbidden = await client.post(f"{base}/images/{back}/restore", headers=as_member(bob, alice))
    assert forbidden.status_code == 403
    res = await client.post(f"{base}/images/{back}/restore", headers=alice.headers)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "in_review"  # a different image goes back to review
    restored = body["images"][0]
    assert restored["id"] == back and restored["slot"] == 0
    assert [p["id"] for p in restored["previous"]] == [image["id"], image["previous"][0]["id"]]
    assert (await client.get(restored["url"])).status_code == 200
    missing = await client.post(f"{base}/images/nope/restore", headers=alice.headers)
    assert missing.status_code == 404


async def test_a_new_image_on_an_approved_post_goes_back_to_review(
    client: AsyncClient, alice: Account
) -> None:
    model()
    item = await generate(client, alice, SeqLLM(GOOD))
    base = f"{API}/content/{item['id']}"
    await client.post(f"{base}/submit", headers=alice.headers)
    await client.post(f"{base}/approve", headers=alice.headers)
    res = await client.post(f"{base}/images/regenerate", headers=alice.headers)
    assert res.json()["status"] == "in_review"


async def test_instagram_posts_need_their_image_to_be_scheduled(
    client: AsyncClient, alice: Account
) -> None:
    set_image_model(FakeImageModel(error="no image"))
    item = await generate(client, alice, SeqLLM(GOOD))
    base = f"{API}/content/{item['id']}"
    await client.post(f"{base}/submit", headers=alice.headers)
    await client.post(f"{base}/approve", headers=alice.headers)
    await slot(client, alice, item["id"], datetime.now(UTC) + timedelta(days=1))
    res = await client.post(f"{base}/schedule", headers=alice.headers)
    assert res.status_code == 409 and res.json()["error"]["code"] == "image_missing"

    model()
    await illustrate(uuid.UUID(item["id"]))
    res = await client.post(f"{base}/schedule", headers=alice.headers)
    assert res.status_code == 200 and res.json()["status"] == "scheduled"


async def test_ai_revision_redoes_the_image_only_when_asked(
    client: AsyncClient, alice: Account
) -> None:
    model()
    item = await sent_back(client, alice, "Use a brighter background photo.")
    first = item["images"][0]["id"]
    m = model()
    rev = (await revise(client, alice, item["id"])).json()
    assert await run_workflow(uuid.UUID(rev["run_id"])) == "completed"
    after = (await client.get(f"{API}/content/{item['id']}", headers=alice.headers)).json()
    assert after["images"][0]["id"] != first
    assert "Use a brighter background photo." in m.calls[-1]["prompt"]  # the comment guides it

    text_only = await sent_back(client, alice, "Mention the 45-hour burn time.")
    before = text_only["images"][0]["id"]
    rev = (await revise(client, alice, text_only["id"])).json()
    await run_workflow(uuid.UUID(rev["run_id"]))
    run = (await client.get(f"{API}/workflows/runs/{rev['run_id']}", headers=alice.headers)).json()
    step = next(s for s in run["steps"] if s["node"] == "creative_asset")
    assert step["output_summary"].startswith("Kept the current image")
    kept = (await client.get(f"{API}/content/{text_only['id']}", headers=alice.headers)).json()
    assert kept["images"][0]["id"] == before


def test_compose_sizes_logo_and_slide_text() -> None:
    photo = Image.new("RGB", (900, 1200), (180, 160, 140))
    img = compose.fit(photo, compose.SIZES["4:5"])
    assert img.size == (1080, 1350)
    img = compose.slide_text(
        img, heading="Pick a 6-inch hoop", text="Easy to hold.", number="2/5", colors=["#c2477a"]
    )
    img = compose.overlay_logo(img, png(), "top-left", 14)
    assert img.size == (1080, 1350)
    # The logo landed in the top-left corner (its colour, not the photo's).
    assert img.getpixel((60, 60)) != (180, 160, 140)
