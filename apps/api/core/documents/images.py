"""Stored images as small `data:` URIs, the only kind of URL `render_pdf` loads."""

from __future__ import annotations

import io
import logging
import uuid
from base64 import b64encode

from PIL import Image, ImageOps

from core.files.models import File
from core.files.services import servable_file
from core.files.storage import get_presigner

logger = logging.getLogger(__name__)

_FORMATS = ("JPEG", "PNG", "WEBP")
# A small file can declare far more pixels than its size suggests. A JPEG is decoded already
# scaled down, so it may be larger.
MAX_JPEG_PIXELS = 50_000_000
# Decoded at full size: 64 MB at 4 bytes a pixel, and a few times that while it is converted.
MAX_FULL_DECODE_PIXELS = 16_000_000
_FULL_DECODE_FORMATS = frozenset({"PNG", "WEBP"})


def _on_white(image: Image.Image) -> Image.Image:
    layer = image.convert("RGBA")
    page = Image.new("RGB", layer.size, "white")
    page.paste(layer, mask=layer)
    return page


def _thumbnail(content: bytes, *, max_px: int, keep_transparency: bool) -> str:
    with Image.open(io.BytesIO(content), formats=_FORMATS) as opened:
        full_decode = opened.format in _FULL_DECODE_FORMATS
        if opened.width * opened.height > (
            MAX_FULL_DECODE_PIXELS if full_decode else MAX_JPEG_PIXELS
        ):
            raise ValueError(f"The image is {opened.width} by {opened.height} pixels.")
        image: Image.Image = opened
        if image.mode == "P":
            # Pillow scales a palette image by dropping pixels.
            image = image.convert("RGBA" if image.has_transparency_data else "RGB")
        image.thumbnail((max_px, max_px))
        # A phone stores a portrait photo sideways, with a tag saying so.
        image = ImageOps.exif_transpose(image)

    buffer = io.BytesIO()
    if image.has_transparency_data and keep_transparency:
        mime_type = "image/png"
        image.convert("RGBA").save(buffer, format="PNG")
    else:
        mime_type = "image/jpeg"
        flat = _on_white(image) if image.has_transparency_data else image.convert("RGB")
        flat.save(buffer, format="JPEG", quality=85)
    return f"data:{mime_type};base64,{b64encode(buffer.getvalue()).decode('ascii')}"


def thumbnail_data_uri(
    file: File | None,
    *,
    purpose: str,
    tenant_id: uuid.UUID,
    max_px: int,
    keep_transparency: bool = False,
) -> str:
    """The stored image at most `max_px` on its longer side, or "" when it cannot be printed.

    "" covers no file, a file that is not a ready `purpose` upload of this school (never opened),
    and content that cannot be read, which is logged: one bad image must not fail a whole document.
    A JPEG cut short prints as far as it goes: WeasyPrint sets Pillow's LOAD_TRUNCATED_IMAGES.
    Runs no query, and holds one full-size image at a time. A see-through image is put on white,
    which makes a far smaller JPEG, unless ``keep_transparency``.
    """
    file = servable_file(file)
    if file is None or file.tenant_id != tenant_id or file.purpose != purpose:
        return ""
    try:
        with get_presigner().open(storage_key=file.storage_key) as stored:
            content = stored.read()
        return _thumbnail(content, max_px=max_px, keep_transparency=keep_transparency)
    except Exception:
        logger.exception("Image file %s cannot be read, so it is left out of the PDF.", file.pk)
        return ""
