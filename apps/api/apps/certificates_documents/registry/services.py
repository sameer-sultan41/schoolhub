"""The permanent registry: issuing an approved document, duplicating and revoking a certificate.

Lock order, everywhere: a document's row, then its certificate's (`pdfs.lock_certificate`).
- `issue` then takes the serial counter, just before it writes the new certificate's row.
- `issue_duplicate` locks the original pair first and takes the serial counter last.
- `revoke` locks the original pair first, then each duplicate's pair in id order.
So a duplicate is either made before its original is revoked, and revoked with it, or refused.
A transaction that issues several certificates takes the counters in `series_by_document` order.
"""

from __future__ import annotations

import copy
import datetime
import secrets
import uuid
from collections.abc import Callable, Collection
from functools import cache, partial
from typing import Any, NamedTuple

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.certificates_documents.documents.rules import (
    ALREADY_ISSUED,
    AlreadyIssuedThisSession,
    assert_subject_eligible,
)
from apps.certificates_documents.documents.services import lock_document
from apps.certificates_documents.integrity import violates
from apps.certificates_documents.merge.resolve import (
    current_or_last_enrolment,
    current_or_last_enrolments,
    current_session,
)
from apps.certificates_documents.models import (
    CertificateStatus,
    CertificateVerificationRoute,
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    IssuedCertificate,
    TemplateCategory,
)
from apps.certificates_documents.registry.numbering import (
    allocate_serial,
    serial_series,
    serial_values,
)
from apps.certificates_documents.registry.pdfs import lock_certificate
from apps.certificates_documents.rendering.layout import assert_images_readable
from apps.certificates_documents.tasks import notify_certificate_revoked
from apps.school_organization.models import AcademicSession
from apps.staff_management.models import Staff
from apps.student_management.models import Student, StudentEnrollment
from apps.student_management.services import attach_transfer_certificate
from core.api.exceptions import DomainRuleViolation

ISSUE_KEY = "certificates.certificate.issue"
REVOKE_KEY = "certificates.certificate.revoke"

VERIFICATION_CODE_BYTES = 32  # 43 characters, `VERIFICATION_CODE_LENGTH`

NOT_APPROVED = "Only an approved document can be issued."
EXPIRY_NOT_ALLOWED = "A certificate given once per session cannot expire."
EXPIRY_PAST = "The expiry must be in the future."
SERIAL_TAKEN = (
    "Another certificate already has this serial number. Two templates' serial formats make the "
    "same numbers: change one of them."
)
DUPLICATE_OF_DUPLICATE = "This is a duplicate. Issue another one from the original certificate."
DUPLICATE_OF_REVOKED = "A revoked certificate cannot be duplicated."
ALREADY_REVOKED = "This certificate is already revoked."
REASON_REQUIRED = "Give a reason for revoking this certificate."

_holder_length = IssuedCertificate._meta.get_field("holder_name").max_length
assert _holder_length is not None  # a CharField always has one
MAX_HOLDER_LENGTH: int = _holder_length


class Issued(NamedTuple):
    """The new certificate, with its document before and after, both read under the row lock."""

    certificate: IssuedCertificate
    before: GeneratedDocument
    after: GeneratedDocument
    transfer_linked: bool


class Revoked(NamedTuple):
    certificate: IssuedCertificate
    duplicate_ids: list[uuid.UUID]


@transaction.atomic
def issue(
    document: GeneratedDocument,
    *,
    actor_id: uuid.UUID,
    expires_at: datetime.datetime | None = None,
    check_images: Callable[[DocumentTemplate], object] = assert_images_readable,
) -> Issued:
    """Number an approved document and enter it in the registry.

    The document keeps the template version it was prepared from, active or not. The serial is
    allocated last, so other issues wait for its counter only briefly, and an issue refused at any
    point gives its number back. Reading an image can be slow, so a caller that issues several
    certificates, and holds their counters, passes a `check_images` that uses its own earlier check.
    """
    before = lock_document(document)
    if before.status != DocumentStatus.APPROVED:
        raise DomainRuleViolation({"status": NOT_APPROVED})
    template = before.document_template
    now = timezone.now()
    if expires_at is not None:
        if template.one_per_session:
            raise DomainRuleViolation({"expires_at": EXPIRY_NOT_ALLOWED})
        if expires_at <= now:
            raise DomainRuleViolation({"expires_at": EXPIRY_PAST})
    subject = before.student or before.staff
    assert_subject_eligible(template, subject)
    check_images(template)

    certificate = _register(
        before,
        issued_at=now,
        session=_session_of(subject),
        actor_id=actor_id,
        one_per_session=template.one_per_session,
        holder_name=_holder_name(before)[:MAX_HOLDER_LENGTH],
        expires_at=expires_at,
    )

    after = copy.copy(before)
    after.status = DocumentStatus.ISSUED
    after.updated_by = actor_id
    after.save(update_fields=["status", "updated_by", "updated_at"])
    transfer_linked = (
        after.student_id is not None
        and template.category == TemplateCategory.TRANSFER_CERTIFICATE
        and attach_transfer_certificate(
            student_id=after.student_id, document_id=after.pk, actor_id=actor_id
        )
    )
    return Issued(certificate, before, after, transfer_linked)


def series_by_document(documents: Collection[GeneratedDocument]) -> dict[uuid.UUID, str]:
    """The number series each document would take now, by the document's id.

    It uses the session and date rules of `issue`, with one query for all the enrolments.
    """
    enrolments = current_or_last_enrolments(
        {document.student_id for document in documents if document.student_id is not None}
    )
    current = cache(current_session)
    now = timezone.now()
    series: dict[uuid.UUID, str] = {}
    for document in documents:
        session = _session_of(
            document.student or document.staff,
            enrolment_of=lambda student: enrolments.get(student.pk),
            current=current,
        )
        template = document.document_template
        values = _serial_values(template, session, issued_at=now, current=current)
        series[document.pk] = serial_series(template, values)
    return series


@transaction.atomic
def issue_duplicate(original: IssuedCertificate, *, actor_id: uuid.UUID) -> IssuedCertificate:
    """Issue another copy of a certificate, with its own serial, code, date and PDF.

    It prints what the original printed, so the holder's eligibility and the approval are not asked
    again, and the original's expiry still applies.
    """
    locked = lock_certificate(original.pk)
    if locked.is_duplicate:
        raise DomainRuleViolation({"original_certificate_id": DUPLICATE_OF_DUPLICATE})
    if locked.status == CertificateStatus.REVOKED:
        raise DomainRuleViolation({"status": DUPLICATE_OF_REVOKED})
    source = locked.generated_document
    assert_images_readable(source.document_template)
    document = GeneratedDocument.objects.create(
        tenant_id=source.tenant_id,
        document_template=source.document_template,
        subject_type=source.subject_type,
        student=source.student,
        staff=source.staff,
        merge_data=source.merge_data,
        purpose=source.purpose,
        status=DocumentStatus.ISSUED,
        preparer_ids=[actor_id],
        approved_by=source.approved_by,
        approved_at=source.approved_at,
        created_by=actor_id,
        updated_by=actor_id,
    )
    return _register(
        document,
        issued_at=timezone.now(),
        session=locked.academic_session,
        actor_id=actor_id,
        one_per_session=locked.one_per_session,
        holder_name=locked.holder_name,
        expires_at=locked.expires_at,
        is_duplicate=True,
        original_certificate=locked,
    )


@transaction.atomic
def revoke(certificate: IssuedCertificate, *, actor_id: uuid.UUID, reason: str) -> Revoked:
    """Revoke a certificate and its duplicates; revoking a duplicate leaves the original valid.

    A duplicate revoked earlier keeps its own reason, person and time.
    """
    reason = reason.strip()
    if not reason:
        raise DomainRuleViolation({"reason": REASON_REQUIRED})
    locked = lock_certificate(certificate.pk)
    if locked.status == CertificateStatus.REVOKED:
        raise DomainRuleViolation({"status": ALREADY_REVOKED})
    # The original's lock keeps out a new duplicate, so this list is complete.
    copies = [
        lock_certificate(pk)
        for pk in IssuedCertificate.objects.filter(original_certificate=locked)
        .order_by("id")
        .values_list("pk", flat=True)
    ]
    duplicates = [row for row in copies if row.status == CertificateStatus.ISSUED]
    now = timezone.now()
    for row in (locked, *duplicates):
        row.status = CertificateStatus.REVOKED
        row.revoked_at = now
        row.revoked_by = actor_id
        row.revoke_reason = reason
        row.updated_by = actor_id
        row.save(
            update_fields=[
                "status",
                "revoked_at",
                "revoked_by",
                "revoke_reason",
                "updated_by",
                "updated_at",
            ]
        )
    # One notice for the request. A queue that is down does not undo the revocation.
    transaction.on_commit(
        partial(
            notify_certificate_revoked.delay,
            tenant_id=str(locked.tenant_id),
            certificate_id=str(locked.pk),
        ),
        robust=True,
    )
    return Revoked(locked, [row.pk for row in duplicates])


def _register(
    document: GeneratedDocument,
    *,
    issued_at: datetime.datetime,
    session: AcademicSession | None,
    actor_id: uuid.UUID,
    **values: Any,
) -> IssuedCertificate:
    """Number the document and write its registry row and public route."""
    template = document.document_template
    code = secrets.token_urlsafe(VERIFICATION_CODE_BYTES)
    try:
        with transaction.atomic():
            certificate = IssuedCertificate.objects.create(
                tenant_id=document.tenant_id,
                generated_document=document,
                certificate_type=template.category,
                template_code=template.code,
                student=document.student,
                staff=document.staff,
                academic_session=session,
                verification_code=code,
                issued_at=issued_at,
                approved_by=document.approved_by,
                auto_approved=document.approved_by is None,
                created_by=actor_id,
                updated_by=actor_id,
                serial_number=allocate_serial(
                    template, _serial_values(template, session, issued_at=issued_at)
                ),
                **values,
            )
    except IntegrityError as error:
        refusal = _refusal(error)
        if refusal is None:
            raise
        # `from None`: the database's message quotes the row it refused.
        raise refusal from None
    CertificateVerificationRoute.objects.create(
        code=code, tenant_id=document.tenant_id, certificate=certificate
    )
    return certificate


def _session_of(
    subject: Student | Staff | None,
    *,
    enrolment_of: Callable[[Student], StudentEnrollment | None] = current_or_last_enrolment,
    current: Callable[[], AcademicSession | None] = current_session,
) -> AcademicSession | None:
    """A student's own session, which `rules` checks too; otherwise the school's current one."""
    if not isinstance(subject, Student):
        return current()
    enrolment = enrolment_of(subject)
    return enrolment.academic_session if enrolment else None


def _serial_values(
    template: DocumentTemplate,
    session: AcademicSession | None,
    *,
    issued_at: datetime.datetime,
    current: Callable[[], AcademicSession | None] = current_session,
) -> dict[str, str]:
    """A student with no enrolment prints the school's current session."""
    printed = session or current()
    return serial_values(
        session_name=printed.name if printed else "",
        issued_on=timezone.localdate(issued_at, template.tenant.zone),
    )


def _holder_name(document: GeneratedDocument) -> str:
    """The name the document prints, else the person's; blank for a document about nobody."""
    subject = document.student or document.staff
    if subject is None:
        return ""
    printed = document.merge_data.get(f"{document.subject_type}.full_name")
    return printed or subject.full_name


def _refusal(error: IntegrityError) -> DomainRuleViolation | None:
    if violates(error, "issued_certificates_one_active") or violates(
        error, "issued_certificates_one_active_custom"
    ):
        return AlreadyIssuedThisSession({"student_id": ALREADY_ISSUED})
    if violates(error, "issued_certificates_unique_serial"):
        return DomainRuleViolation({"serial_format": SERIAL_TAKEN})
    return None
