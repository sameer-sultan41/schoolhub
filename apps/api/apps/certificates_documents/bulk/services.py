"""Bulk generation: one draft per person, made in a background job, and bulk submit and issue.

A bulk job runs after its request, so it reads the requester's keys and record scope again and
never takes them from the job. Its drafts carry it as `batch_job`, and it skips anyone who has one.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from functools import partial
from typing import TYPE_CHECKING, Any

from django.db import IntegrityError
from django.db.models import Q, QuerySet
from django.http import Http404
from rest_framework.exceptions import NotFound

from apps.certificates_documents.approvals import services as approval_services
from apps.certificates_documents.approvals.directory import ApproverDirectory
from apps.certificates_documents.bulk.outcomes import Refusal, Refused, attempt, run_each
from apps.certificates_documents.documents import services as document_services
from apps.certificates_documents.documents.audit import document_state
from apps.certificates_documents.documents.services import (
    GENERATE_KEY,
    TEMPLATE_NOT_ACTIVE,
    VIEW_KEY,
    WRONG_SUBJECT,
    Change,
    reachable_people,
)
from apps.certificates_documents.integrity import violates
from apps.certificates_documents.job_requester import JobRefused, requester
from apps.certificates_documents.merge.resolve import LEAVER_STATUSES, current_session
from apps.certificates_documents.models import (
    ONE_PER_BATCH_STAFF_CONSTRAINT,
    ONE_PER_BATCH_STUDENT_CONSTRAINT,
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    IssuedCertificate,
    SubjectType,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.registry import services as registry_services
from apps.certificates_documents.rendering.layout import assert_images_readable
from apps.certificates_documents.tasks import bulk_generate_task
from apps.school_organization.models import Class, Department, Section
from apps.school_organization.services import SECTION_SCOPE
from apps.staff_management.models import EmploymentStatus, Staff
from apps.student_management.models import EnrollmentStatus, Student, StudentEnrollment
from core.api.exceptions import DomainRuleViolation
from core.audit.services import record_system_audit
from core.jobs.services import create_job, enqueue_job, update_progress_if_due
from core.rbac.models import User
from core.rbac.permissions import scope_queryset
from core.tenancy.context import tenant_atomic

if TYPE_CHECKING:
    from core.jobs.models import BackgroundJob

logger = logging.getLogger(__name__)

BULK_GENERATE_JOB = "certificates.bulk_generate"
MAX_NAMED_PEOPLE = 500

NO_SUCH_PERSON = "No such student or staff member."
NOT_GENERATED = "This document could not be prepared."
NOT_SUBMITTED = "This document could not be submitted."
NOT_ISSUED = "This document could not be issued."
REQUESTER_GONE = "The person who asked for these documents can no longer sign in."
REQUESTER_NOT_ALLOWED = "The person who asked for these documents may no longer prepare them."
TEMPLATE_GONE = "The template is no longer active."

SELECTORS: dict[str, str] = {
    "section_id": SubjectType.STUDENT,
    "class_id": SubjectType.STUDENT,
    "student_ids": SubjectType.STUDENT,
    "department_id": SubjectType.STAFF,
    "staff_ids": SubjectType.STAFF,
}
ID_LISTS = frozenset({"student_ids", "staff_ids"})


@dataclass(frozen=True)
class Selection:
    """Whom to prepare documents for: one selector and its value, as sent."""

    selector: str
    value: Any

    @property
    def is_id_list(self) -> bool:
        return self.selector in ID_LISTS


class GenerationStopped(Exception):
    """A job broke after its people were known; the cause is the error. Its drafts are kept."""

    def __init__(self, total: int) -> None:
        super().__init__(total)
        self.total = total


def queue_generation(
    template: DocumentTemplate,
    selection: Selection,
    *,
    manual: Mapping[str, str],
    purpose: str,
    user: User,
) -> BackgroundJob:
    """Queue the job. A named section, class or department in which the caller can prepare for
    nobody answers like one that does not exist."""
    if template.status != TemplateStatus.ACTIVE:
        raise DomainRuleViolation({"document_template_id": TEMPLATE_NOT_ACTIVE})
    if SELECTORS[selection.selector] != template.subject_type:
        raise DomainRuleViolation({selection.selector: WRONG_SUBJECT})
    if not selection.is_id_list and not _group_people(selection, template, user).exists():
        raise Http404
    value = selection.value
    job = create_job(
        tenant_id=template.tenant_id,
        job_type=BULK_GENERATE_JOB,
        payload={
            "document_template_id": str(template.pk),
            "selector": selection.selector,
            "value": [str(pk) for pk in value] if selection.is_id_list else str(value),
            "manual": dict(manual),
            "purpose": purpose,
        },
        actor_id=user.pk,
    )
    enqueue_job(job=job, task=bulk_generate_task)
    return job


def generate_job(job: BackgroundJob, *, actor_id: uuid.UUID) -> dict[str, Any]:
    """One draft for each person the requester can reach now; a refusal does not stop the rest."""
    payload = job.payload
    selection = Selection(payload["selector"], payload["value"])
    with tenant_atomic(job.tenant_id):
        user = requester(
            job.tenant_id,
            actor_id,
            permission=GENERATE_KEY,
            gone=REQUESTER_GONE,
            not_allowed=REQUESTER_NOT_ALLOWED,
        )
        template = _active_template(payload["document_template_id"])
        made = _made(job, template)
        chosen = _chosen_ids(selection, template, user)
    total = len(made.union(chosen))
    waiting = [pk for pk in chosen if pk not in made]
    try:
        failures = _generate_each(job, template, waiting, user)
    except Exception as exc:
        raise GenerationStopped(total) from exc
    return {
        "total": total,
        "generated": total - len(failures),
        "failed": len(failures),
        "failures": failures,
    }


def drafts_made(job: BackgroundJob) -> int:
    with tenant_atomic(job.tenant_id):
        return GeneratedDocument.objects.filter(batch_job=job).count()


def _generate_each(
    job: BackgroundJob, template: DocumentTemplate, waiting: list[uuid.UUID], user: User
) -> list[dict[str, str]]:
    """A draft for each person, committed one at a time; the people refused, and why."""
    failures: list[dict[str, str]] = []
    last_progress = 0
    for done, subject_id in enumerate(waiting, start=1):
        with tenant_atomic(job.tenant_id):
            outcome = attempt(
                partial(_generate_one, job, template, subject_id, user),
                what=f"bulk generation for {template.subject_type} {subject_id}",
                failed_message=NOT_GENERATED,
                log=logger,
            )
        if isinstance(outcome, Refusal):
            failures.append({"subject_id": str(subject_id), **outcome._asdict()})
        last_progress = update_progress_if_due(
            job=job, done=done, total=len(waiting), last_written=last_progress
        )
    return failures


def bulk_submit(
    documents: Iterable[GeneratedDocument],
    *,
    actor_id: uuid.UUID,
    directory: ApproverDirectory,
    on_submitted: Callable[[Change], object],
) -> dict[uuid.UUID, dict[str, Any]]:
    """Submit each draft on its own; each outcome is its new status, or why it was not sent."""

    def submit(document: GeneratedDocument) -> str:
        change = approval_services.submit(document, actor_id=actor_id, directory=directory)
        on_submitted(change)
        return change.after.status

    return run_each(
        documents, submit, what="bulk submission", failed_message=NOT_SUBMITTED, log=logger
    )


def bulk_issue(
    documents: Iterable[GeneratedDocument],
    *,
    actor_id: uuid.UUID,
    on_issued: Callable[[registry_services.Issued], object],
) -> tuple[dict[uuid.UUID, dict[str, Any]], list[IssuedCertificate]]:
    """Issue each approved document; the outcomes, and the certificates that need a PDF.

    The caller has locked the documents. A refused one gives its number back with its savepoint.
    """
    documents = list(documents)
    series = registry_services.series_by_document(documents)
    images = _image_checks(documents)
    certificates: list[IssuedCertificate] = []

    def check_images(template: DocumentTemplate) -> None:
        checked = images[template.pk]
        if isinstance(checked, Refusal):
            raise Refused(checked)

    def issue(document: GeneratedDocument) -> str:
        issued = registry_services.issue(document, actor_id=actor_id, check_images=check_images)
        on_issued(issued)
        certificates.append(issued.certificate)
        return DocumentStatus.ISSUED.value

    outcomes = run_each(
        documents,
        issue,
        what="bulk issue",
        failed_message=NOT_ISSUED,
        log=logger,
        # A series' counter stays locked until the commit, so every batch takes them in one order.
        # The format alone is not the series: `{session}` differs between students.
        order=lambda document: (series[document.pk], document.pk),
    )
    return outcomes, certificates


def _image_checks(documents: Iterable[GeneratedDocument]) -> dict[uuid.UUID, Any]:
    """Each template's images read once, before any counter is locked: a `Refusal`, or None."""
    templates = {row.document_template_id: row.document_template for row in documents}
    return {
        pk: attempt(
            partial(assert_images_readable, template),
            what=f"image check of template {pk}",
            failed_message=NOT_ISSUED,
            log=logger,
        )
        for pk, template in templates.items()
    }


def _active_template(template_id: str) -> DocumentTemplate:
    template = (
        DocumentTemplate.objects.alive()
        .select_related("tenant")
        .filter(pk=template_id, status=TemplateStatus.ACTIVE)
        .first()
    )
    if template is None:
        raise JobRefused(TEMPLATE_GONE)
    return template


def _made(job: BackgroundJob, template: DocumentTemplate) -> set[uuid.UUID]:
    """Whom this job already has a draft for, whatever has happened to the draft since."""
    subject = "student_id" if template.subject_type == SubjectType.STUDENT else "staff_id"
    drafts = GeneratedDocument.objects.filter(batch_job=job)
    return set(drafts.values_list(subject, flat=True))


def _chosen_ids(selection: Selection, template: DocumentTemplate, user: User) -> list[uuid.UUID]:
    if selection.is_id_list:
        return [uuid.UUID(pk) for pk in selection.value]
    return list(
        _group_people(selection, template, user).order_by("pk").values_list("pk", flat=True)
    )


def _group_people(selection: Selection, template: DocumentTemplate, user: User) -> QuerySet[Any]:
    """The people of a named group the user can see and prepare a document about."""
    group = _visible_groups(selection.selector, user).filter(pk=selection.value)
    if selection.selector == "department_id":
        staff = Staff.objects.filter(
            department__in=group,
            employment_status__in=(EmploymentStatus.ACTIVE, EmploymentStatus.ON_LEAVE),
        )
        return reachable_people(staff, user)

    enrolments = StudentEnrollment.objects.alive()
    if selection.selector == "section_id":
        enrolments = enrolments.filter(section__in=group)
    else:
        enrolments = enrolments.filter(school_class__in=group)
    statuses = Q(status=EnrollmentStatus.ACTIVE)
    if template.category == TemplateCategory.TRANSFER_CERTIFICATE:
        # Its students have left, so the active ones alone would never be the right list.
        statuses |= Q(status__in=LEAVER_STATUSES)
    enrolments = enrolments.filter(statuses)
    session = current_session()
    if session is not None:
        enrolments = enrolments.filter(academic_session=session)
    return reachable_people(Student.objects.filter(pk__in=enrolments.values("student_id")), user)


def _visible_groups(selector: str, user: User) -> QuerySet[Any]:
    if selector == "section_id":
        sections = Section.objects.alive()
        return scope_queryset(sections, user, permission="school.section.view", **SECTION_SCOPE)
    if selector == "class_id":
        # Classes belong to no campus; the students below are narrowed to the user's campuses.
        classes = Class.objects.alive()
        return scope_queryset(classes, user, permission="school.class.view", campus_field=None)
    departments = Department.objects.alive()
    return scope_queryset(
        departments, user, permission="school.department.view", campus_allows_null=True
    )


def _generate_one(
    job: BackgroundJob, template: DocumentTemplate, subject_id: uuid.UUID, user: User
) -> None:
    is_student = template.subject_type == SubjectType.STUDENT
    try:
        subject = document_services.find_subject(
            template,
            student_id=subject_id if is_student else None,
            staff_id=None if is_student else subject_id,
            user=user,
        )
    except Http404 as exc:
        raise NotFound(NO_SUCH_PERSON) from exc
    try:
        document = document_services.create_draft(
            template=template,
            subject=subject,
            manual=job.payload["manual"],
            purpose=job.payload["purpose"],
            actor_id=user.pk,
            batch_job=job,
        )
    except IntegrityError as exc:
        # Another run of this job made it first, which is what was asked for.
        if violates(exc, ONE_PER_BATCH_STUDENT_CONSTRAINT) or violates(
            exc, ONE_PER_BATCH_STAFF_CONSTRAINT
        ):
            return
        raise
    # As when one draft is made: a document its preparer could not open again is not kept.
    own = GeneratedDocument.objects.filter(pk=document.pk)
    for key in (VIEW_KEY, GENERATE_KEY):
        own = scope_queryset(own, user, permission=key)
    if not own.exists():
        raise NotFound(NO_SUCH_PERSON)
    record_system_audit(
        job.tenant_id, "create", document, context=document_state(document), actor_id=user.pk
    )
