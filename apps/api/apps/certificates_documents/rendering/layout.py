"""One certificate as a complete HTML page: header, body, signatories and footer.

Only the body holds a school's own markup, and it is sanitised. Everything else is escaped text,
and every value used in CSS comes from the fixed maps below. The layout is styled by `#id` only:
a body keeps `class` but never `id`, so it cannot pick up or change the layout's styles.
"""

from __future__ import annotations

import datetime
import uuid
from dataclasses import dataclass
from typing import Literal

from django.db import models

from apps.certificates_documents.merge.catalog import DOCUMENT_DATE
from apps.certificates_documents.merge.placeholders import fill
from apps.certificates_documents.models import DocumentTemplate, Orientation, PaperSize
from apps.certificates_documents.rendering.images import (
    ImageUnavailable,
    image_data_uri,
    read_image,
)
from apps.certificates_documents.templates.sanitise import clean_body
from apps.certificates_documents.uploads import SIGNATURE
from apps.school_organization.uploads import SCHOOL_LOGO
from core.api.exceptions import DomainRuleViolation
from core.documents.html import attr, text
from core.tenancy.models import TenantSettings

type DocumentMode = Literal["sample", "draft", "issued", "duplicate"]

RTL_LANGUAGES = frozenset({"ar", "fa", "he", "ps", "sd", "ur"})


class HeaderAlign(models.TextChoices):
    START = "start", "Start"
    CENTER = "center", "Centre"
    END = "end", "End"


class NameSource(models.TextChoices):
    APPROVER = "approver", "The approver's name"
    FIXED = "fixed", "A fixed name"


# A sample carries its word too: with the school's signature on it, it would pass for a real one.
_WATERMARKS = {"sample": "SAMPLE", "draft": "DRAFT", "duplicate": "DUPLICATE"}
_NUMBERED_MODES = frozenset({"issued", "duplicate"})
_UNNUMBERED_FOOTERS = {"sample": "Sample, not a certificate", "draft": "Draft, not issued"}
# Stands in for a signature the reader may not see; `#signatories p` gives it a similar size.
_SIGNATURE_PLACEHOLDER = "<p>Signature on file</p>"

LOGO_UNREADABLE = "The school's logo cannot be read. Upload it again in the school's settings."
SIGNATURE_UNREADABLE = (
    "A stored signature cannot be read. Make a new version of the template with a readable "
    "signature, then prepare a new document from it."
)

_PAPER = {PaperSize.A4.value: "A4", PaperSize.LETTER.value: "letter"}
_ORIENTATION = {
    Orientation.PORTRAIT.value: "portrait",
    Orientation.LANDSCAPE.value: "landscape",
}
_ALIGN = {choice.value: choice.value for choice in HeaderAlign}

_LATIN_FONTS = '"Noto Serif", serif'
_ARABIC_FONTS = '"Noto Naskh Arabic", "Noto Serif", serif'
_URDU_FONTS = '"Noto Nastaliq Urdu", "Noto Naskh Arabic", "Noto Serif", serif'

# The footer sits in the page margin, which is painted after the body, on a white background.
_CSS = """
@page {
  size: %(paper)s %(orientation)s;
  margin: 16mm 18mm 36mm 18mm;
  @bottom-center { content: element(footer); width: 100%%; }
}
body { margin: 0; direction: %(direction)s; font-family: %(fonts)s; font-size: 12pt; }
#header { text-align: %(align)s; margin-bottom: 10mm; }
#logo { max-height: 24mm; max-width: 60mm; }
#school { font-size: 18pt; font-weight: bold; }
#title { font-size: 16pt; margin-top: 4mm; }
#subtitle { font-size: 11pt; }
#signatories { width: 100%%; margin-top: 16mm; table-layout: fixed; break-inside: avoid; }
#signatories td { text-align: center; vertical-align: bottom; padding: 0 4mm; }
#signatories img { max-height: 18mm; max-width: 45mm; }
#signatories p {
  height: 18mm; max-width: 45mm; margin: 0 auto; line-height: 18mm;
  border: 0.3mm dashed #888; color: #888; font-size: 9pt;
}
#footer { position: running(footer); background: #fff; font-size: 8pt; direction: ltr; }
#footer table { width: 100%%; }
#footer td { vertical-align: middle; }
#qr { width: 24mm; height: 24mm; }
#watermark {
  position: fixed; top: 40%%; left: 0; right: 0; z-index: 1; text-align: center;
  font-size: 72pt; color: #888; opacity: 0.35; transform: rotate(-35deg);
}
"""


@dataclass(frozen=True)
class IssueStamp:
    """What issuing adds to a page. `qr_image` is a `data:` image, or blank for no QR code."""

    serial_number: str
    issued_on: datetime.date
    verify_url: str = ""
    qr_image: str = ""
    approver_name: str = ""
    original_serial: str = ""
    original_issued_on: datetime.date | None = None

    def __post_init__(self) -> None:
        if self.qr_image and not self.qr_image.startswith("data:image/"):
            raise ValueError("qr_image must be a data:image/ URI.")


def _language(locale: str) -> str:
    return locale.replace("_", "-").split("-")[0].lower()


def _fonts(language: str) -> str:
    if language == "ur":
        return _URDU_FONTS
    return _ARABIC_FONTS if language in RTL_LANGUAGES else _LATIN_FONTS


def _image(data_uri: str, *, element_id: str = "") -> str:
    if not data_uri:
        return ""
    identity = f' id="{element_id}"' if element_id else ""
    return f'<img{identity} src="{attr(data_uri)}" alt="">'


def _line(element_id: str, value: object) -> str:
    return f'<div id="{element_id}">{text(value)}</div>' if value else ""


def _logo_id(template: DocumentTemplate) -> uuid.UUID | None:
    if not template.header_config.get("show_logo", True):
        return None
    settings = TenantSettings.objects.first()
    return settings.logo_file_id if settings else None


def _signature_id(signatory: dict) -> str | None:
    # Only a fixed person has a stored signature: another's must not appear over an approver.
    if signatory.get("name_source") != NameSource.FIXED:
        return None
    return signatory.get("signature_file_id")


def assert_images_readable(template: DocumentTemplate) -> None:
    """Refuse to issue a certificate whose PDF would miss an image the school set up.

    No image set up is fine: a signatory without one signs by hand.
    """
    try:
        read_image(_logo_id(template), purpose=SCHOOL_LOGO.key)
    except ImageUnavailable:
        raise DomainRuleViolation({"logo_file_id": LOGO_UNREADABLE}) from None
    try:
        for signatory in template.signatory_config:
            read_image(_signature_id(signatory), purpose=SIGNATURE.key)
    except ImageUnavailable:
        raise DomainRuleViolation({"signatory_config": SIGNATURE_UNREADABLE}) from None


def _stored_image(file_id: uuid.UUID | str | None, *, purpose: str, mode: DocumentMode) -> str:
    """An issued page raises `ImageUnavailable` where a preview prints a blank."""
    read = read_image if mode in _NUMBERED_MODES else image_data_uri
    return read(file_id, purpose=purpose)


def _header(template: DocumentTemplate, mode: DocumentMode) -> str:
    config = template.header_config
    logo_uri = _stored_image(_logo_id(template), purpose=SCHOOL_LOGO.key, mode=mode)
    logo = _image(logo_uri, element_id="logo")
    school = template.tenant.name if config.get("show_school_name", True) else ""
    return (
        f'<div id="header">{logo}{_line("school", school)}'
        f"{_line('title', config.get('title'))}{_line('subtitle', config.get('subtitle'))}</div>"
    )


def _signatories(
    template: DocumentTemplate, *, mode: DocumentMode, approver_name: str, show_signatures: bool
) -> str:
    cells = []
    for signatory in template.signatory_config:
        fixed = signatory.get("name_source") == NameSource.FIXED
        name = signatory.get("name") if fixed else approver_name
        image_id = _signature_id(signatory)
        if image_id and not show_signatures:
            signature = _SIGNATURE_PLACEHOLDER
        else:
            signature = _image(_stored_image(image_id, purpose=SIGNATURE.key, mode=mode))
        cells.append(
            f"<td>{signature}<div>{text(name)}</div><div>{text(signatory.get('title'))}</div></td>"
        )
    return f'<table id="signatories"><tr>{"".join(cells)}</tr></table>' if cells else ""


def _footer(mode: DocumentMode, issue: IssueStamp | None) -> str:
    if issue is None:
        return f'<div id="footer">{_UNNUMBERED_FOOTERS[mode]}</div>'
    lines = [f"Serial number: {text(issue.serial_number)}", f"Issued on: {text(issue.issued_on)}"]
    if mode == "duplicate":
        lines.append(
            f"Duplicate of {text(issue.original_serial)}, "
            f"issued on {text(issue.original_issued_on)}"
        )
    if issue.verify_url:
        lines.append(f"Verify at {text(issue.verify_url)}")
    details = "".join(f"<div>{line}</div>" for line in lines)
    qr = _image(issue.qr_image, element_id="qr")
    return f'<div id="footer"><table><tr><td>{details}</td><td>{qr}</td></tr></table></div>'


def document_html(
    *,
    template: DocumentTemplate,
    merge_data: dict,
    mode: DocumentMode,
    issue: IssueStamp | None,
    show_signatures: bool,
) -> str:
    """The page to hand to `core.documents.pdf.render_pdf`. Call with the tenant bound.

    ``issued`` and ``duplicate`` need an ``issue``, whose date is the one `document.date` prints;
    ``sample`` and ``draft`` refuse one and print today's date at the school.
    Without ``show_signatures`` a placeholder prints where each stored signature would be: a
    signature image can be copied out of a PDF, so only a caller allowed to manage it may get it.
    ``issued`` and ``duplicate`` raise `ImageUnavailable` rather than leave out a stored image.
    """
    if (mode in _NUMBERED_MODES) != (issue is not None):
        raise ValueError(f"Mode '{mode}' was given the wrong issue stamp: {issue!r}.")
    if (
        mode == "duplicate"
        and issue is not None
        and not (issue.original_serial and issue.original_issued_on)
    ):
        raise ValueError("A duplicate names the original's serial number and issue date.")

    language = _language(template.locale or template.tenant.locale)
    direction = "rtl" if language in RTL_LANGUAGES else "ltr"
    css = _CSS % {
        "paper": _PAPER[template.paper_size],
        "orientation": _ORIENTATION[template.orientation],
        "direction": direction,
        "fonts": _fonts(language),
        "align": _ALIGN.get(template.header_config.get("align"), HeaderAlign.CENTER.value),
    }
    printed_on = issue.issued_on if issue else template.tenant.local_date()
    # Cleaned again here, so a row written around the API still cannot place its own markup.
    body = fill(clean_body(template.body_html), {**merge_data, DOCUMENT_DATE: printed_on})
    approver_name = issue.approver_name if issue else ""
    signatories = _signatories(
        template, mode=mode, approver_name=approver_name, show_signatures=show_signatures
    )
    return (
        f'<!DOCTYPE html><html lang="{attr(language)}" dir="{direction}">'
        f'<head><meta charset="utf-8"><title>{text(template.name)}</title>'
        f"<style>{css}</style></head><body>"
        f"{_footer(mode, issue)}{_line('watermark', _WATERMARKS.get(mode))}"
        f"{_header(template, mode)}"
        f'<div id="content">{body}</div>'
        f"{signatories}</body></html>"
    )
