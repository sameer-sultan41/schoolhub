"""Student ID cards as one PDF, one card per page (student-management.md §6, §17)."""

from __future__ import annotations

import io
import uuid
from base64 import b64encode
from dataclasses import dataclass

import qrcode

from apps.school_organization.uploads import SCHOOL_LOGO
from apps.student_management.models import EnrollmentStatus, Student, StudentEnrollment
from apps.student_management.uploads import STUDENT_PHOTO
from core.documents import render_pdf
from core.documents.html import attr, text
from core.documents.images import thumbnail_data_uri
from core.tenancy.context import tenant_atomic
from core.tenancy.models import Tenant, TenantSettings

# About 300 dots per inch at the printed sizes below.
_PHOTO_MAX_PX = 540
_LOGO_MAX_PX = 720

_SILHOUETTE = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 35 45">'
    '<rect width="35" height="45" fill="#eceef1"/>'
    '<circle cx="17.5" cy="17" r="7" fill="#b4bac3"/>'
    '<path d="M4 45c0-10 6-16 13.5-16S31 35 31 45z" fill="#b4bac3"/></svg>'
)
_NO_PHOTO_URI = "data:image/svg+xml;base64," + b64encode(_SILHOUETTE.encode()).decode("ascii")

# The placeholder and the logo are styles, so a batch holds each of them once, not once per card.
# Noto Sans has no Arabic letters: Urdu and Arabic names take the second font.
_STYLES = f"""
  @page {{ size: A4; margin: 12mm; }}
  .card {{
    break-after: page;
    padding: 24px;
    font-family: "Noto Sans", "Noto Naskh Arabic", sans-serif;
    overflow-wrap: anywhere;
  }}
  .logo {{ height: 22mm; margin-bottom: 3mm; }}
  .school {{ font-size: 16pt; text-align: center; margin: 0 0 8mm; }}
  .person {{ position: relative; min-height: 45mm; padding-left: 42mm; }}
  .photo {{
    position: absolute; top: 0; left: 0; width: 35mm; height: 45mm; object-fit: cover;
  }}
  .no-photo {{ background: url("{_NO_PHOTO_URI}") no-repeat; }}
  .person h2 {{ margin: 0 0 3mm; }}
  .person p {{ margin: 0 0 2mm; }}
  .qr {{ width: 30mm; height: 30mm; }}
  .admission-number {{ font-variant-numeric: tabular-nums; }}
"""


@dataclass(frozen=True)
class IdCardBatch:
    pdf: bytes
    count: int
    #: Cards printed with the placeholder although the student has a photo on record.
    unreadable_photos: int


def _qr_data_uri(value: str) -> str:
    buffer = io.BytesIO()
    qrcode.make(value).save(buffer, format="PNG")
    return "data:image/png;base64," + b64encode(buffer.getvalue()).decode("ascii")


def _header(*, school_name: str, has_logo: bool) -> str:
    logo = '<div class="logo"></div>' if has_logo else ""
    return f'{logo}<h1 class="school">{text(school_name)}</h1>'


def _card(
    student: Student, enrollment: StudentEnrollment | None, *, header: str, photo_uri: str
) -> str:
    photo = (
        f'<img class="photo" src="{attr(photo_uri)}" alt="" />'
        if photo_uri
        else '<div class="photo no-photo"></div>'
    )
    placement = (
        f'<p class="placement">{text(enrollment.school_class.name)}'
        f" - {text(enrollment.section.name)}</p>"
        if enrollment
        else ""
    )
    qr_code = _qr_data_uri(f"{student.tenant_id}:{student.admission_number}")
    return (
        f'<div class="card">{header}<div class="person">{photo}'
        f"<h2>{text(student.full_name)}</h2>"
        f'<p class="admission-number">{text(student.admission_number)}</p>'
        f"{placement}"
        f"<p>{text(student.campus.name)}</p>"
        f'<img class="qr" src="{attr(qr_code)}" alt="" />'
        "</div></div>"
    )


def render_id_cards_pdf(*, student_ids: list[uuid.UUID], tenant_id: uuid.UUID) -> IdCardBatch:
    """One card per live student: any other id is skipped, so ``count`` can be below the ids given.

    The QR code holds `{tenant_id}:{admission_number}`; nothing resolves it yet.
    """
    with tenant_atomic(tenant_id):
        school_name = Tenant.objects.get(pk=tenant_id).name
        settings = TenantSettings.objects.select_related("logo_file").first()
        students = list(
            Student.objects.alive()
            .filter(pk__in=student_ids)
            .select_related("campus", "photo_file")
        )
        # The last row per student wins, which is the one `services.active_enrollment` returns.
        enrollments = {
            enrollment.student_id: enrollment
            for enrollment in StudentEnrollment.objects.alive()
            .filter(student__in=students, status=EnrollmentStatus.ACTIVE)
            .select_related("school_class", "section")
            .order_by("enrollment_date", "-pk")
        }

    # Storage is read with no transaction open, so a large batch holds no database connection.
    logo_uri = thumbnail_data_uri(
        settings.logo_file if settings else None,
        purpose=SCHOOL_LOGO.key,
        tenant_id=tenant_id,
        max_px=_LOGO_MAX_PX,
        keep_transparency=True,
    )
    logo_style = (
        f'.logo {{ background: url("{logo_uri}") center / contain no-repeat; }}' if logo_uri else ""
    )
    header = _header(school_name=school_name, has_logo=bool(logo_uri))
    cards = []
    unreadable_photos = 0
    for student in students:
        photo_uri = thumbnail_data_uri(
            student.photo_file,
            purpose=STUDENT_PHOTO.key,
            tenant_id=tenant_id,
            max_px=_PHOTO_MAX_PX,
        )
        if student.photo_file_id and not photo_uri:
            unreadable_photos += 1
        cards.append(
            _card(student, enrollments.get(student.pk), header=header, photo_uri=photo_uri)
        )
    pdf = render_pdf(
        f'<html><head><meta charset="utf-8" /><style>{_STYLES}{logo_style}</style></head>'
        f"<body>{''.join(cards)}</body></html>"
    )
    return IdCardBatch(pdf=pdf, count=len(students), unreadable_photos=unreadable_photos)
