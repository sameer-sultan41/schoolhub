"""Issuing an approved document into the permanent registry (decision 11).

Lock order: the document's row, then the serial counter, then the new certificate's row.
"""

from __future__ import annotations

import copy
import datetime
import secrets
import uuid
from typing import NamedTuple

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.certificates_documents.documents.rules import (
    ALREADY_ISSUED,
    AlreadyIssuedThisSession,
    assert_subject_eligible,
)
from apps.certificates_documents.documents.services import lock_document
from apps.certificates_documents.integrity import violates
from apps.certificates_documents.merge.resolve import current_or_last_enrolment, current_session
from apps.certificates_documents.models import (
    CertificateVerificationRoute,
    DocumentStatus,
    GeneratedDocument,
    IssuedCertificate,
    TemplateCategory,
)
from apps.certificates_documents.registry.numbering import allocate_serial
from apps.certificates_documents.rendering.layout import assert_images_readable
from apps.school_organization.models import AcademicSession
from apps.staff_management.models import Staff
from apps.student_management.models import Student
from apps.student_management.services import attach_transfer_certificate
from core.api.exceptions import DomainRuleViolation

ISSUE_KEY = "certificates.certificate.issue"

VERIFICATION_CODE_BYTES = 32  # 43 characters, `VERIFICATION_CODE_LENGTH`

NOT_APPROVED = "Only an approved document can be issued."
EXPIRY_NOT_ALLOWED = "A certificate given once per session cannot expire."
EXPIRY_PAST = "The expiry must be in the future."
SERIAL_TAKEN = (
    "Another certificate already has this serial number. Two templates' serial formats make the "
    "same numbers: change one of them."
)

_holder_length = IssuedCertificate._meta.get_field("holder_name").max_length
assert _holder_length is not None  # a CharField always has one
MAX_HOLDER_LENGTH: int = _holder_length


class Issued(NamedTuple):
    """The new certificate, with its document before and after, both read under the row lock."""

    certificate: IssuedCertificate
    before: GeneratedDocument
    after: GeneratedDocument
    transfer_linked: bool


@transaction.atomic
def issue(
    document: GeneratedDocument,
    *,
    actor_id: uuid.UUID,
    expires_at: datetime.datetime | None = None,
) -> Issued:
    """Number an approved document and enter it in the registry.

    The document keeps the template version it was prepared from, active or not. The serial is
    allocated last, so other issues wait for its counter only briefly, and an issue refused at any
    point gives its number back.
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
    assert_images_readable(template)

    session = _session_of(subject)
    printed_session = session or current_session()
    code = secrets.token_urlsafe(VERIFICATION_CODE_BYTES)
    try:
        with transaction.atomic():
            certificate = IssuedCertificate.objects.create(
                tenant_id=before.tenant_id,
                generated_document=before,
                certificate_type=template.category,
                template_code=template.code,
                student=before.student,
                staff=before.staff,
                academic_session=session,
                one_per_session=template.one_per_session,
                verification_code=code,
                holder_name=_holder_name(before)[:MAX_HOLDER_LENGTH],
                issued_at=now,
                approved_by=before.approved_by,
                auto_approved=before.approved_by is None,
                expires_at=expires_at,
                created_by=actor_id,
                updated_by=actor_id,
                serial_number=allocate_serial(
                    template,
                    session_name=printed_session.name if printed_session else "",
                    issued_on=timezone.localdate(now, before.tenant.zone),
                ),
            )
    except IntegrityError as error:
        refusal = _refusal(error)
        if refusal is None:
            raise
        # `from None`: the database's message quotes the row it refused.
        raise refusal from None
    CertificateVerificationRoute.objects.create(
        code=code, tenant_id=before.tenant_id, certificate=certificate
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


def _session_of(subject: Student | Staff | None) -> AcademicSession | None:
    """A student's own session, which `rules` checks too; otherwise the school's current one."""
    if not isinstance(subject, Student):
        return current_session()
    enrolment = current_or_last_enrolment(subject)
    return enrolment.academic_session if enrolment else None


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
