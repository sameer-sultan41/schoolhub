"""Printable copy labels: one QR code, title and shelf mark per copy, laid out on A4."""

from __future__ import annotations

import base64
import io
from collections.abc import Iterable, Sequence
from uuid import UUID

import qrcode

from apps.library.models import BookCopy
from core.documents import html as document_html
from core.documents import render_pdf
from core.tenancy.context import tenant_atomic

#: The most labels one request prints: about ten pages.
MAX_LABEL_COPIES = 200

_STYLES = """
  @page { size: A4; margin: 10mm; }
  body { font-family: sans-serif; font-size: 8pt; margin: 0; }
  .label {
    display: inline-block;
    width: 60mm;
    height: 34mm;
    box-sizing: border-box;
    padding: 2mm;
    border: 0.2mm dashed #999;
    overflow: hidden;
    vertical-align: top;
    page-break-inside: avoid;
  }
  .label img { float: left; width: 22mm; height: 22mm; margin-right: 2mm; }
  .title { height: 14mm; overflow: hidden; overflow-wrap: anywhere; font-weight: bold; }
  .code { overflow-wrap: anywhere; }
"""


def _qr_data_uri(value: str) -> str:
    buffer = io.BytesIO()
    qrcode.make(value).save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()


def _label(copy: BookCopy) -> str:
    qr = _qr_data_uri(copy.barcode or copy.accession_no)
    return (
        '<div class="label">'
        f'<img src="{document_html.attr(qr)}" alt="" />'
        f'<div class="title">{document_html.text(copy.book_title.title)}</div>'
        f'<div class="code">{document_html.text(copy.accession_no)}</div>'
        f'<div class="code">{document_html.text(copy.shelf_location)}</div>'
        "</div>"
    )


def labels_html(copies: Iterable[BookCopy]) -> str:
    labels = "".join(_label(copy) for copy in copies)
    return (
        f'<html><head><meta charset="utf-8" /><style>{_STYLES}</style></head>'
        f"<body>{labels}</body></html>"
    )


def render_labels_pdf(*, copy_ids: Sequence[UUID], tenant_id: UUID) -> tuple[bytes, int]:
    """The labels in the order asked for, and how many there are.

    The caller has already checked that the requester may read every copy.
    """
    with tenant_atomic(tenant_id):
        copies = (
            BookCopy.objects.alive().filter(pk__in=copy_ids).select_related("book_title").in_bulk()
        )
    ordered = [copies[copy_id] for copy_id in copy_ids if copy_id in copies]
    return render_pdf(labels_html(ordered)), len(ordered)
