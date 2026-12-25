"""Documents before they are issued: preparing a draft, editing it and cancelling it.

Submitting and deciding live in `approvals.services`, which reuses the helpers here.

Every write to a stored document locks its row first and reads the status, the values and the
preparers under that lock. `preparer_ids` only grows: nobody in it may approve (decision 6).
"""

from __future__ import annotations

import copy
import uuid
from collections.abc import Callable, Iterable, Mapping
from typing import TYPE_CHECKING, Any, NamedTuple

from django.db import transaction
from django.http import Http404
from django.utils import timezone

from apps.certificates_documents.documents.rules import assert_subject_eligible
from apps.certificates_documents.merge.catalog import DOCUMENT_PURPOSE
from apps.certificates_documents.merge.placeholders import MANUAL_KEY
from apps.certificates_documents.merge.resolve import (
    missing_fields,
    read_values,
    refuse_missing,
    requester_fields,
    resolve,
)
from apps.certificates_documents.models import (
    OPEN_DOCUMENT_STATUSES,
    ApprovalStepDecision,
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    SubjectType,
    TemplateStatus,
)
from apps.staff_management.models import Staff
from apps.student_management.models import Student
from core.api.exceptions import DomainRuleViolation
from core.rbac.permissions import scope_queryset

if TYPE_CHECKING:
    from django.db.models import QuerySet

    from core.jobs.models import BackgroundJob
    from core.rbac.models import User

VIEW_KEY = "certificates.document.view"
GENERATE_KEY = "certificates.document.generate"
REQUEST_KEY = "certificates.certificate.request"
STUDENT_VIEW_KEY = "students.student.view"
STAFF_VIEW_KEY = "staff.staff.view"

_purpose_length = GeneratedDocument._meta.get_field("purpose").max_length
assert _purpose_length is not None  # a CharField always has one
MAX_PURPOSE_LENGTH: int = _purpose_length

# `rejected` is final and an issued certificate is revoked instead (decision 9).
CANCELLABLE_STATUSES = frozenset(OPEN_DOCUMENT_STATUSES)

TEMPLATE_NOT_ACTIVE = "Only an active template can be used."
SUBJECT_NEEDED = "Choose the person this document is about."
WRONG_SUBJECT = "This template is not about this kind of person."
NOT_A_DRAFT = "Only a draft can be edited."
NOT_CANCELLABLE = "This document can no longer be cancelled."
REASON_NEEDED = "Say why this document is being cancelled."
CANCELLED_NOTE = "Closed: the document was cancelled."


class Change(NamedTuple):
    """One document before and after a write, both read under its row lock."""

    before: GeneratedDocument
    after: GeneratedDocument


def find_subject(
    template: DocumentTemplate,
    *,
    student_id: uuid.UUID | None,
    staff_id: uuid.UUID | None,
    user: User,
) -> Student | Staff | None:
    """The person a template is about, if ``user`` may both see them and prepare their documents.

    Anyone else answers 404, as a person of another school does (ADR-0004).
    """
    needed = {SubjectType.STUDENT: "student_id", SubjectType.STAFF: "staff_id"}.get(
        SubjectType(template.subject_type)
    )
    errors = {}
    for field, value in (("student_id", student_id), ("staff_id", staff_id)):
        if field == needed and value is None:
            errors[field] = SUBJECT_NEEDED
        elif field != needed and value is not None:
            errors[field] = WRONG_SUBJECT
    if errors:
        raise DomainRuleViolation(errors)
    if needed is None:
        return None

    if needed == "student_id":
        rows = reachable_people(Student.objects.filter(pk=student_id), user)
    else:
        rows = reachable_people(Staff.objects.filter(pk=staff_id), user)
    subject = rows.select_related("campus").first()
    if subject is None:
        raise Http404
    return subject


def reachable_people(rows: QuerySet[Any], user: User) -> QuerySet[Any]:
    """Those students or staff the caller may both see and prepare a document about."""
    rows = rows.filter(deleted_at__isnull=True)
    if rows.model is Student:
        rows = scope_queryset(rows, user, permission=STUDENT_VIEW_KEY)
    else:
        rows = scope_queryset(rows, user, permission=STAFF_VIEW_KEY)
    return scope_queryset(rows, user, permission=GENERATE_KEY)


@transaction.atomic
def create_draft(
    *,
    template: DocumentTemplate,
    subject: Student | Staff | None,
    manual: Mapping[str, str],
    purpose: str = "",
    actor_id: uuid.UUID,
    requested_in_portal: bool = False,
    batch_job: BackgroundJob | None = None,
) -> GeneratedDocument:
    """A draft with its values read from the record now. The caller has scoped `subject`.

    A portal request may leave blank what only the office can supply. An edit and a submission
    call `resolve`, which refuses those blanks.
    """
    if template.status != TemplateStatus.ACTIVE:
        raise DomainRuleViolation({"document_template_id": TEMPLATE_NOT_ACTIVE})
    if _subject_type(subject) != template.subject_type:
        raise DomainRuleViolation({"document_template_id": WRONG_SUBJECT})
    _assert_purpose_fits(purpose)
    assert_subject_eligible(template, subject)
    read: Callable[..., dict[str, str]]
    read = _requested_values if requested_in_portal else resolve
    return GeneratedDocument.objects.create(
        tenant_id=template.tenant_id,
        document_template=template,
        subject_type=template.subject_type,
        student=subject if isinstance(subject, Student) else None,
        staff=subject if isinstance(subject, Staff) else None,
        merge_data=read(template=template, subject=subject, manual=manual, purpose=purpose),
        purpose=purpose,
        requested_in_portal=requested_in_portal,
        batch_job=batch_job,
        preparer_ids=[actor_id],
        created_by=actor_id,
        updated_by=actor_id,
    )


@transaction.atomic
def update_draft(
    document: GeneratedDocument,
    *,
    manual: Mapping[str, str] | None = None,
    purpose: str | None = None,
    actor_id: uuid.UUID,
) -> Change:
    """Change the typed values; the record fields are read again from the live record.

    `manual` replaces only the fields it names, and a blank value clears one.
    """
    row = lock_document(document)
    before = copy.copy(row)
    if row.status != DocumentStatus.DRAFT:
        raise DomainRuleViolation({"status": NOT_A_DRAFT})
    if purpose is not None:
        _assert_purpose_fits(purpose)
        row.purpose = purpose
    read_record_again(row, manual)
    add_preparer(row, actor_id)
    row.updated_by = actor_id
    row.save(update_fields=["purpose", "merge_data", "preparer_ids", "updated_by", "updated_at"])
    return Change(before, row)


@transaction.atomic
def cancel(document: GeneratedDocument, *, actor_id: uuid.UUID, reason: str) -> Change:
    """Drop a document that is not issued yet.

    A reason is required once it was submitted, and whenever a family asked for it and someone
    else cancels, because the family is shown the reason.
    """
    row = lock_document(document)
    before = copy.copy(row)
    if row.status not in CANCELLABLE_STATUSES:
        raise DomainRuleViolation({"status": NOT_CANCELLABLE})
    reason = reason.strip()
    someone_elses_request = row.requested_in_portal and row.created_by != actor_id
    if not reason and (row.status != DocumentStatus.DRAFT or someone_elses_request):
        raise DomainRuleViolation({"reason": REASON_NEEDED})
    row.status = DocumentStatus.CANCELLED
    row.cancel_reason = reason
    row.updated_by = actor_id
    row.save(update_fields=["status", "cancel_reason", "updated_by", "updated_at"])
    close_open_steps(row, CANCELLED_NOTE)
    return Change(before, row)


def lock_document(document: GeneratedDocument) -> GeneratedDocument:
    # No joins: only the document is locked, not its template or student.
    return GeneratedDocument.objects.alive().select_for_update().get(pk=document.pk)


def lock_documents(documents: Iterable[GeneratedDocument]) -> list[GeneratedDocument]:
    """Lock several in one order for every caller, so two overlapping batches cannot deadlock."""
    ids = [document.pk for document in documents]
    return list(
        GeneratedDocument.objects.alive().select_for_update().filter(pk__in=ids).order_by("pk")
    )


def read_record_again(row: GeneratedDocument, manual: Mapping[str, str] | None = None) -> None:
    """Resolve every value from the live record, keeping the typed ones; the caller saves."""
    stored = {key: value for key, value in row.merge_data.items() if MANUAL_KEY.fullmatch(key)}
    row.merge_data = resolve(
        template=row.document_template,
        subject=row.student or row.staff,
        manual={**stored, **(manual or {})},
        purpose=row.purpose,
    )


def add_preparer(row: GeneratedDocument, actor_id: uuid.UUID) -> None:
    if actor_id not in row.preparer_ids:
        # A new list: the copy taken before the write shares the old one.
        row.preparer_ids = [*row.preparer_ids, actor_id]


def close_open_steps(row: GeneratedDocument, note: str) -> None:
    """Skip every step still waiting, so that none of them looks decidable."""
    now = timezone.now()
    for step in row.approvals.all():
        if step.decision == ApprovalStepDecision.PENDING:
            step.decision = ApprovalStepDecision.SKIPPED
            step.decided_at = now
            step.note = note
            step.save(update_fields=["decision", "decided_at", "note", "updated_at"])


def _requested_values(
    *,
    template: DocumentTemplate,
    subject: Student | Staff | None,
    manual: Mapping[str, str],
    purpose: str,
) -> dict[str, str]:
    """`resolve`, refusing only the blanks the requester could have filled in."""
    values = read_values(template=template, subject=subject, manual=manual, purpose=purpose)
    fillable = {DOCUMENT_PURPOSE, *(field["key"] for field in requester_fields(template))}
    missing = missing_fields(template, values)
    refuse_missing({key: message for key, message in missing.items() if key in fillable})
    return values


def _subject_type(subject: Student | Staff | None) -> SubjectType:
    if isinstance(subject, Student):
        return SubjectType.STUDENT
    return SubjectType.STAFF if isinstance(subject, Staff) else SubjectType.OTHER


def _assert_purpose_fits(purpose: str) -> None:
    if len(purpose) > MAX_PURPOSE_LENGTH:
        raise DomainRuleViolation({"purpose": f"Use at most {MAX_PURPOSE_LENGTH} characters."})
