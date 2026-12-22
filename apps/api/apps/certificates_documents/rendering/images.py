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


def image_data_uri(file_id: uuid.UUID | str | None, *, purpose: str) -> str:
    """The bound tenant's file as a `data:` URI, or "" when it is not a ready image of ``purpose``.

    Blank rather than an error: a lost upload must not stop the document from rendering.
    """
    if not file_id:
        return ""
    file = File.objects.alive().filter(pk=file_id, purpose=purpose, status=FileStatus.READY).first()
    if file is None:
        logger.warning("Certificate image %s is not a ready '%s' file.", file_id, purpose)
        return ""
    try:
        with get_presigner().open(storage_key=file.storage_key) as stored:
            content = stored.read()
    except FileNotFoundError:
        content = b""
    mime_type = _image_type(content)
    if mime_type is None:
        logger.warning("Certificate image %s has no readable image content.", file_id)
        return ""
    return f"data:{mime_type};base64,{b64encode(content).decode('ascii')}"
