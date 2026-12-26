"""Certificates a student or guardian asks for through the portal.

A request is an ordinary draft that the office completes. The caller reaches a student only
through their own link to them (`Student.filter_owned_by_user`), never through staff scope.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from typing import TYPE_CHECKING

from django.db import IntegrityError, transaction
from django.db.models import QuerySet
from django.http import Http404

from apps.certificates_documents.documents import services as documents
from apps.certificates_documents.documents.rules import AlreadyIssuedThisSession
from apps.certificates_documents.integrity import violates
from apps.certificates_documents.merge.resolve import requester_fields
from apps.certificates_documents.models import (
    ONE_OPEN_REQUEST_CONSTRAINT,
    OPEN_DOCUMENT_STATUSES,
    CertificateStatus,
    DocumentTemplate,
    GeneratedDocument,
    SubjectType,
    TemplateStatus,
)
from apps.certificates_documents.tasks import notify_certificate_requested
from apps.student_management.models import Student
from core.api.exceptions import DomainRuleViolation
from core.files.services import servable_file

if TYPE_CHECKING:
    from core.files.models import File
    from core.rbac.models import User

NOT_REQUESTABLE = "This certificate cannot be requested here."
ALREADY_REQUESTED = "A request for this certificate is already open for this student."
ALREADY_ISSUED = (
    "The student already has this certificate for this session. The school office can help if you "
    "need another copy."
)
NOT_YOURS_TO_FILL = "This certificate has no such field for you to fill in."
NOT_CANCELLABLE = "Only a request the office has not sent for approval can be cancelled."


def find_own_student(student_id: uuid.UUID, *, user: User) -> Student:
    """The caller's own record, or a child they have portal access to; anyone else is a 404."""
    rows = Student.filter_owned_by_user(Student.objects.alive().filter(pk=student_id), user)
    student = rows.select_related("campus").first()
    if student is None:
        raise Http404
    return student


def requestable_templates() -> QuerySet[DocumentTemplate]:
    return DocumentTemplate.objects.alive().filter(
        status=TemplateStatus.ACTIVE,
        subject_type=SubjectType.STUDENT,
        requestable_in_portal=True,
    )


def request_certificate(
    *,
    template: DocumentTemplate,
    student: Student,
    manual: Mapping[str, str],
    purpose: str,
    actor_id: uuid.UUID,
) -> GeneratedDocument:
    """A draft for the office to complete. The caller has checked that `student` is theirs."""
    if not requestable_templates().filter(pk=template.pk).exists():
        raise DomainRuleViolation({"template_id": NOT_REQUESTABLE})
    # The same answer for an office-only field and an unknown one.
    if set(manual) - {field["key"] for field in requester_fields(template)}:
        raise DomainRuleViolation({"manual": NOT_YOURS_TO_FILL})
    if _has_open_request(template, student):
        raise DomainRuleViolation({"template_id": ALREADY_REQUESTED})
    try:
        with transaction.atomic():
            return documents.create_draft(
                template=template,
                subject=student,
                manual=manual,
                purpose=purpose,
                actor_id=actor_id,
                requested_in_portal=True,
            )
    except AlreadyIssuedThisSession as error:
        # The staff wording tells the reader to issue a duplicate.
        raise DomainRuleViolation({"student_id": ALREADY_ISSUED}) from error
    except IntegrityError as error:
        # Two requests at once both pass the check above.
        if not violates(error, ONE_OPEN_REQUEST_CONSTRAINT):
            raise
        raise DomainRuleViolation({"template_id": ALREADY_REQUESTED}) from error


def _has_open_request(template: DocumentTemplate, student: Student) -> bool:
    """For any version or language: the constraint knows only the template row."""
    return (
        GeneratedDocument.objects.alive()
        .filter(
            student=student,
            requested_in_portal=True,
            status__in=OPEN_DOCUMENT_STATUSES,
            document_template__code=template.code,
        )
        .exists()
    )


def cancel_request(document: GeneratedDocument, *, actor_id: uuid.UUID) -> documents.Change:
    try:
        # With no reason given, `cancel` accepts a draft only, and reads the status under its lock.
        return documents.cancel(document, actor_id=actor_id, reason="")
    except DomainRuleViolation as error:
        raise DomainRuleViolation({"status": NOT_CANCELLABLE}) from error


def downloadable_file(document: GeneratedDocument) -> File | None:
    """The PDF while its certificate stands; a revoked one is no longer handed to the family."""
    file = servable_file(document.file)
    if file is None or document.issued_certificate.status != CertificateStatus.ISSUED:
        return None
    return file


def queue_office_notice(document: GeneratedDocument) -> None:
    """Tell the office once the request is saved. A queue that is down does not fail the request."""
    tenant_id, document_id = str(document.tenant_id), str(document.pk)
    transaction.on_commit(
        lambda: notify_certificate_requested.delay(tenant_id=tenant_id, document_id=document_id),
        robust=True,
    )
