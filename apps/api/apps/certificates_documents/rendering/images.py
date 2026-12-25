"""Uploaded images as `data:` URIs, the only kind of URL the PDF renderer loads."""

from __future__ import annotations

import logging
import uuid
from base64 import b64encode

from core.files.models import File, FileStatus
from core.files.storage import get_presigner

logger = logging.getLogger(__name__)


def _image_type(content: bytes) -> str | None:
    """The type from the bytes themselves: the stored mime type is what the uploader claimed."""
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if content.startswith(b"RIFF") and content[8:12] == b"WEBP":
        return "image/webp"
    return None


class ImageUnavailable(Exception):
    """A file that is configured but is not a ready, readable image. Names the file by id only."""


def read_image(file_id: uuid.UUID | str | None, *, purpose: str) -> str:
    """The bound tenant's file as a `data:` URI, or "" when no file is configured."""
    if not file_id:
        return ""
    file = File.objects.alive().filter(pk=file_id, purpose=purpose, status=FileStatus.READY).first()
    if file is None:
        raise ImageUnavailable(f"Certificate image {file_id} is not a ready '{purpose}' file.")
    try:
        with get_presigner().open(storage_key=file.storage_key) as stored:
            content = stored.read()
    except FileNotFoundError:
        content = b""
    mime_type = _image_type(content)
    if mime_type is None:
        raise ImageUnavailable(f"Certificate image {file_id} has no readable image content.")
    return f"data:{mime_type};base64,{b64encode(content).decode('ascii')}"


def image_data_uri(file_id: uuid.UUID | str | None, *, purpose: str) -> str:
    """`read_image`, but blank for an unreadable file: a preview must still render."""
    try:
        return read_image(file_id, purpose=purpose)
    except ImageUnavailable as error:
        logger.warning("%s", error)
        return ""
