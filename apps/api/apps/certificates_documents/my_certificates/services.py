"""Certificates a student or guardian asks for through the portal.

A request is an ordinary draft that the office completes. The caller reaches a student only
through their own link to them (`Student.filter_owned_by_user`), never through staff scope.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Mapping
from typing import TYPE_CHECKING

from django.db import IntegrityError, transaction
from django.db.models import QuerySet
from django.http import Http404

from apps.certificates_documents.documents import services as documents
from apps.certificates_documents.integrity import violates
from apps.certificates_documents.merge.resolve import requester_fields
from apps.certificates_documents.models import (
    ONE_OPEN_REQUEST_CONSTRAINT,
    DocumentTemplate,
    GeneratedDocument,
    SubjectType,
    TemplateStatus,
)
from apps.certificates_documents.notifications import notify_request_received
from apps.student_management.models import Student
from core.api.exceptions import DomainRuleViolation

if TYPE_CHECKING:
    from core.rbac.models import User

logger = logging.getLogger(__name__)

NOT_REQUESTABLE = "This certificate cannot be requested here."
ALREADY_REQUESTED = "A request for this certificate is already open for this student."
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
    except IntegrityError as error:
        if not violates(error, ONE_OPEN_REQUEST_CONSTRAINT):
            raise
        raise DomainRuleViolation({"template_id": ALREADY_REQUESTED}) from error


def cancel_request(document: GeneratedDocument, *, actor_id: uuid.UUID) -> documents.Change:
    try:
        # With no reason given, `cancel` accepts a draft only, and reads the status under its lock.
        return documents.cancel(document, actor_id=actor_id, reason="")
    except DomainRuleViolation as error:
        raise DomainRuleViolation({"status": NOT_CANCELLABLE}) from error


def tell_office(document: GeneratedDocument) -> None:
    """A failed notice does not undo the request."""
    try:
        with transaction.atomic():
            notify_request_received(document)
    except Exception:
        logger.exception("the office notice failed for certificate request %s", document.pk)
