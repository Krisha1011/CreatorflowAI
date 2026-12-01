"""Pillow work the image model must not do: exact platform sizes, the real logo, and
readable slide text in the brand's font and colours (models garble logos and words).
"""

import io
from dataclasses import dataclass

from PIL import Image, ImageDraw, ImageFont, ImageOps, UnidentifiedImageError

# Final pixel sizes per aspect ratio (what platforms recommend for feed posts).
SIZES: dict[str, tuple[int, int]] = {
    "4:5": (1080, 1350),
    "1:1": (1080, 1080),
    "9:16": (1080, 1920),
    "16:9": (1920, 1080),
}
# Instagram feed is portrait 4:5; LinkedIn and Facebook are square (the brand default).
PLATFORM_ASPECT = {"instagram": "4:5", "linkedin": "1:1", "facebook": "1:1", "youtube": "16:9"}
ALLOWED_UPLOADS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
MAX_PIXELS = 40_000_000  # refuse decompression bombs
THUMB = 480
LOGO_POSITIONS = ("top-left", "top-right", "bottom-left", "bottom-right")

Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class BadImage(ValueError):
    pass


@dataclass
class CleanImage:
    data: bytes
    thumb: bytes
    mime: str
    width: int
    height: int


def _open(data: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise BadImage("That file isn't a readable JPEG, PNG or WebP image") from exc
    return img


def _encode(img: Image.Image, fmt: str) -> bytes:
    buf = io.BytesIO()
    if fmt == "JPEG":
        img.convert("RGB").save(buf, "JPEG", quality=88, optimize=True)
    else:
        img.save(buf, fmt)
    return buf.getvalue()


def clean_upload(data: bytes) -> CleanImage:
    """Check the real file type, apply the camera rotation, and re-encode without
    metadata (EXIF can carry the GPS location of the photo)."""
    img = _open(data)
    fmt = img.format or ""
    if fmt not in ALLOWED_UPLOADS:
        raise BadImage("Upload a JPEG, PNG or WebP image")
    img = ImageOps.exif_transpose(img)
    keep_alpha = fmt in ("PNG", "WEBP") and img.mode in ("RGBA", "LA", "P")
    img = img.convert("RGBA" if keep_alpha else "RGB")
    out_fmt = "PNG" if keep_alpha else "JPEG"
    thumb = img.copy()
    thumb.thumbnail((THUMB, THUMB))
    return CleanImage(
        data=_encode(img, out_fmt),
        thumb=_encode(thumb, out_fmt),
        mime="image/png" if keep_alpha else "image/jpeg",
        width=img.width,
        height=img.height,
    )


def fit(img: Image.Image, size: tuple[int, int]) -> Image.Image:
    """Crop to the target shape around the centre, then resize to exact pixels."""
    return ImageOps.fit(img.convert("RGB"), size, Image.Resampling.LANCZOS)


def overlay_logo(img: Image.Image, logo_bytes: bytes, position: str, size_pct: int) -> Image.Image:
    logo = _open(logo_bytes).convert("RGBA")
    width = max(24, int(img.width * max(5, min(size_pct, 35)) / 100))
    logo = ImageOps.contain(logo, (width, width))
    margin = int(img.width * 0.035)
    x = margin if "left" in position else img.width - logo.width - margin
    y = margin if position.startswith("top") else img.height - logo.height - margin
    base = img.convert("RGBA")
    base.alpha_composite(logo, (x, y))
    return base.convert("RGB")


def _hex(color: str, fallback: tuple[int, int, int]) -> tuple[int, int, int]:
    c = (color or "").lstrip("#")
    if len(c) != 6:
        return fallback
    try:
        return (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16))
    except ValueError:
        return fallback


def _font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    # Pillow's bundled scalable font (Aileron); more fonts can be added later.
    return ImageFont.load_default(size=size)


def _wrap(
    draw: ImageDraw.ImageDraw, text: str, font: object, width: int, max_lines: int
) -> list[str]:
    words, lines, line = text.split(), [], ""
    for word in words:
        trial = f"{line} {word}".strip()
        if draw.textlength(trial, font=font) <= width:  # type: ignore[arg-type]
            line = trial
            continue
        if line:
            lines.append(line)
        line = word
        if len(lines) == max_lines:
            break
    if line and len(lines) < max_lines:
        lines.append(line)
    if len(lines) == max_lines and " ".join(lines) != " ".join(words):
        lines[-1] = lines[-1].rstrip(".,;:") + "…"
    return lines


def slide_text(
    img: Image.Image,
    *,
    heading: str,
    text: str,
    number: str,
    colors: list[str],
) -> Image.Image:
    """A calm dark band at the bottom with the slide's heading and tip, an accent bar in
    the brand colour, and the slide number (e.g. 2/5) in the corner."""
    base = img.convert("RGBA")
    w, h = base.size
    band_top = int(h * 0.56)
    shade = Image.new("RGBA", base.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shade)
    for y in range(band_top, h):
        alpha = int(205 * min(1.0, (y - band_top) / (h * 0.16)))
        sd.line([(0, y), (w, y)], fill=(16, 12, 28, alpha))
    base.alpha_composite(shade)
    draw = ImageDraw.Draw(base)
    accent = _hex(colors[0] if colors else "", (157, 123, 255))
    text_color = (255, 255, 255)
    pad = int(w * 0.07)
    head_font, body_font = _font(int(w * 0.062)), _font(int(w * 0.036))
    head_lines = _wrap(draw, heading, head_font, w - 2 * pad, 3)
    body_lines = _wrap(draw, text, body_font, w - 2 * pad, 4)
    head_h, body_h = int(w * 0.072), int(w * 0.048)
    y = h - pad - len(body_lines) * body_h - len(head_lines) * head_h - int(w * 0.03)
    draw.rectangle([pad, y - int(w * 0.035), pad + int(w * 0.12), y - int(w * 0.022)], fill=accent)
    for line in head_lines:
        draw.text(
            (pad, y), line, font=head_font, fill=text_color, stroke_width=1, stroke_fill=text_color
        )
        y += head_h
    y += int(w * 0.015)
    for line in body_lines:
        draw.text((pad, y), line, font=body_font, fill=(236, 232, 246))
        y += body_h
    num_font = _font(int(w * 0.03))
    tw = draw.textlength(number, font=num_font)
    draw.rounded_rectangle(
        [w - pad - tw - 28, pad - 10, w - pad + 8, pad + int(w * 0.03) + 14],
        radius=20,
        fill=(16, 12, 28, 150),
    )
    draw.text((w - pad - tw - 10, pad), number, font=num_font, fill=text_color)
    return base.convert("RGB")


def to_jpeg(img: Image.Image) -> bytes:
    return _encode(img, "JPEG")


def load(data: bytes) -> Image.Image:
    return _open(data)
