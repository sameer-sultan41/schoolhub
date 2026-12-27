"""The rows of each certificate report (certificates-documents.md §13).

The read and the export job both build rows here, narrowed to what the reader may see under the
report's own key, so a file never holds more than its requester could read. No row carries a
verification code or a merge value, and only the revocation log says who revoked, when or why.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Callable, Iterable
from dataclasses import asdict, dataclass
from typing import Any
from zoneinfo import ZoneInfo

from django.db.models import Count, Exists, OuterRef, Q, QuerySet, Subquery
from django.utils import timezone

from apps.certificates_documents.approvals.directory import ApproverDirectory
from apps.certificates_documents.approvals.eligibility import (
    APPROVE_KEY,
    alive_approvals,
    current_step,
)
from apps.certificates_documents.approvals.services import visible_documents
from apps.certificates_documents.models import (
    CertificateApproval,
    CertificateStatus,
    DocumentStatus,
    GeneratedDocument,
    IssuedCertificate,
)
from apps.student_management.models import StudentEnrollment
from core.exports.tabular import PDF_ROW_LIMIT
from core.rbac.models import User
from core.rbac.permissions import scope_queryset
from core.tenancy.models import Tenant

EXPORT_KEY = "certificates.certificate.export"
REVOCATION_KEY = "certificates.revocation.view"

ISSUANCE = "issuance"
PENDING_AGEING = "pending-ageing"
REVOCATIONS = "revocations"
TEMPLATE_USAGE = "template-usage"

# A read over this many rows becomes a CSV job.
SYNCHRONOUS_ROW_LIMIT = PDF_ROW_LIMIT
MAX_REPORT_RANGE_DAYS = 366

type Row = dict[str, Any]


@dataclass(frozen=True)
class ReportFilters:
    start_date: datetime.date | None = None
    end_date: datetime.date | None = None
    certificate_type: str | None = None
    class_id: uuid.UUID | None = None
    section_id: uuid.UUID | None = None
    issued_by: uuid.UUID | None = None

    def as_payload(self) -> dict[str, str]:
        return {name: str(value) for name, value in asdict(self).items() if value is not None}

    @classmethod
    def from_payload(cls, payload: dict[str, str]) -> ReportFilters:
        def day(name: str) -> datetime.date | None:
            return datetime.date.fromisoformat(payload[name]) if name in payload else None

        def key(name: str) -> uuid.UUID | None:
            return uuid.UUID(payload[name]) if name in payload else None

        return cls(
            start_date=day("start_date"),
            end_date=day("end_date"),
            certificate_type=payload.get("certificate_type"),
            class_id=key("class_id"),
            section_id=key("section_id"),
            issued_by=key("issued_by"),
        )


@dataclass(frozen=True)
class Reader:
    """Who a report is for: only rows they may see under ``permission`` are in it."""

    user: User
    tenant: Tenant
    permission: str


def issuance_rows(filters: ReportFilters, reader: Reader, limit: int | None) -> list[Row]:
    certificates = _certificates(reader).filter(_within("issued_at", filters, reader.tenant.zone))
    if filters.certificate_type is not None:
        certificates = certificates.filter(certificate_type=filters.certificate_type)
    if filters.issued_by is not None:
        certificates = certificates.filter(created_by=filters.issued_by)
    placement = _placement(filters)
    if placement is not None:
        certificates = certificates.filter(placement)
    found = list(certificates.order_by("issued_at", "pk")[:limit])
    names = _names(certificate.created_by for certificate in found)
    return [
        {
            "serial_number": certificate.serial_number,
            "certificate_type": certificate.certificate_type,
            "holder_name": certificate.holder_name,
            "issued_on": timezone.localdate(certificate.issued_at, reader.tenant.zone),
            "issued_by": names.get(certificate.created_by),
            "is_duplicate": certificate.is_duplicate,
            "status": certificate.status,
        }
        for certificate in found
    ]


def pending_documents(user: User, tenant: Tenant) -> QuerySet[GeneratedDocument]:
    """Documents waiting for approval that ``user`` may view or decide."""
    pending = GeneratedDocument.objects.alive().filter(status=DocumentStatus.PENDING_APPROVAL)
    return visible_documents(
        user, pending.values_list("pk", flat=True), directory=ApproverDirectory(tenant.pk)
    )


def pending_ageing_rows(filters: ReportFilters, reader: Reader, limit: int | None) -> list[Row]:
    """Documents waiting for approval that the reader may view or decide, longest waiting first."""
    first_step = (
        CertificateApproval.objects.alive()
        .filter(generated_document=OuterRef("pk"))
        .order_by("created_at")
    )
    documents = (
        pending_documents(reader.user, reader.tenant)
        .annotate(submitted_at=Subquery(first_step.values("created_at")[:1]))
        .select_related("document_template", "student", "staff")
        .prefetch_related(alive_approvals())
        .defer("merge_data")
        .order_by("submitted_at", "pk")[:limit]
    )
    today = reader.tenant.local_date()
    rows: list[Row] = []
    for document in documents:
        subject = document.student or document.staff
        step = current_step(document)
        submitted_on = timezone.localdate(document.submitted_at, reader.tenant.zone)
        rows.append(
            {
                "template_name": document.document_template.name,
                "certificate_type": document.document_template.category,
                "holder_name": subject.full_name if subject is not None else "",
                "current_level": step.level if step is not None else None,
                "level_count": len(document.approvals.all()),
                "submitted_on": submitted_on,
                "days_waiting": (today - submitted_on).days,
            }
        )
    return rows


def revocation_rows(filters: ReportFilters, reader: Reader, limit: int | None) -> list[Row]:
    certificates = _certificates(reader).filter(
        _within("revoked_at", filters, reader.tenant.zone), status=CertificateStatus.REVOKED
    )
    found = list(certificates.order_by("revoked_at", "pk")[:limit])
    names = _names(certificate.revoked_by for certificate in found)
    return [
        {
            "serial_number": certificate.serial_number,
            "certificate_type": certificate.certificate_type,
            "holder_name": certificate.holder_name,
            "issued_on": timezone.localdate(certificate.issued_at, reader.tenant.zone),
            "revoked_on": timezone.localdate(certificate.revoked_at, reader.tenant.zone),
            "revoked_by": names.get(certificate.revoked_by),
            "reason": certificate.revoke_reason,
        }
        for certificate in found
    ]


def template_usage_rows(filters: ReportFilters, reader: Reader, limit: int | None) -> list[Row]:
    """How many documents each template version made in the range, and how many were issued."""
    documents = scope_queryset(
        GeneratedDocument.objects.alive(), reader.user, permission=EXPORT_KEY
    ).filter(_within("created_at", filters, reader.tenant.zone))
    counted = (
        documents.values(
            "document_template_id",
            "document_template__name",
            "document_template__code",
            "document_template__category",
            "document_template__locale",
            "document_template__version",
        )
        .annotate(
            generated_count=Count("pk"),
            issued_count=Count(
                "issued_certificate", filter=Q(issued_certificate__deleted_at__isnull=True)
            ),
        )
        .order_by("document_template__name", "document_template__version", "document_template_id")
    )
    return [
        {
            "template_name": row["document_template__name"],
            "template_code": row["document_template__code"],
            "certificate_type": row["document_template__category"],
            "locale": row["document_template__locale"],
            "version": row["document_template__version"],
            "generated_count": row["generated_count"],
            "issued_count": row["issued_count"],
        }
        for row in counted[:limit]
    ]


@dataclass(frozen=True)
class Report:
    title: str
    permission: str
    build: Callable[[ReportFilters, Reader, int | None], list[Row]]


# The read, the export, the job and the download all take a report's key from here.
REPORTS: dict[str, Report] = {
    ISSUANCE: Report("Issuance register", EXPORT_KEY, issuance_rows),
    PENDING_AGEING: Report("Pending approvals", APPROVE_KEY, pending_ageing_rows),
    REVOCATIONS: Report("Revocation log", REVOCATION_KEY, revocation_rows),
    TEMPLATE_USAGE: Report("Template usage", EXPORT_KEY, template_usage_rows),
}


def build_rows(
    kind: str, *, filters: ReportFilters, user: User, tenant: Tenant, limit: int | None = None
) -> list[Row]:
    report = REPORTS[kind]
    return report.build(filters, Reader(user, tenant, report.permission), limit)


def _certificates(reader: Reader) -> QuerySet[IssuedCertificate]:
    return _scoped_certificates(reader.user, reader.permission).only(
        "serial_number",
        "certificate_type",
        "holder_name",
        "issued_at",
        "is_duplicate",
        "status",
        "revoked_at",
        "revoked_by",
        "revoke_reason",
        "created_by",
    )


def _scoped_certificates(user: User, permission: str) -> QuerySet[IssuedCertificate]:
    scoped: QuerySet[IssuedCertificate] = scope_queryset(
        IssuedCertificate.objects.alive(), user, permission=permission
    )
    return scoped


def _within(field: str, filters: ReportFilters, zone: ZoneInfo) -> Q:
    """Both days included, as the school's calendar counts them."""
    if filters.start_date is None or filters.end_date is None:
        raise ValueError("This report needs a date range.")
    midnight = datetime.time.min
    start = datetime.datetime.combine(filters.start_date, midnight, tzinfo=zone)
    after = datetime.datetime.combine(
        filters.end_date + datetime.timedelta(days=1), midnight, tzinfo=zone
    )
    return Q((f"{field}__gte", start), (f"{field}__lt", after))


def _placement(filters: ReportFilters) -> Exists | None:
    """The holder sat in this class and section in the certificate's own session."""
    if filters.class_id is None and filters.section_id is None:
        return None
    enrolments = StudentEnrollment.objects.alive().filter(
        student=OuterRef("student"), academic_session=OuterRef("academic_session")
    )
    if filters.class_id is not None:
        enrolments = enrolments.filter(school_class_id=filters.class_id)
    if filters.section_id is not None:
        enrolments = enrolments.filter(section_id=filters.section_id)
    return Exists(enrolments)


def _names(user_ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID | None, str | None]:
    """Names in one query; someone with no name gets None, never their email address."""
    wanted = {user_id for user_id in user_ids if user_id is not None}
    people = User.objects.filter(pk__in=wanted).only("first_name", "last_name")
    return {
        person.pk: f"{person.first_name} {person.last_name}".strip() or None for person in people
    }
