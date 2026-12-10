"""The enrollment handoff (module doc §7.1, §17; D11): an accepted applicant becomes a student.

One transaction, through student-management's own services (ADR-0013): create the
student, create or reuse the guardian staff chose, link it as primary and fee-responsible,
add it as the emergency contact, enroll into the chosen section, then copy each verified
application document into a new `student.document` File.

It takes the campaign's seat lock (`lock_campaign_seats`), then the application, then
the decision, the order approval uses, so two enrollers of one applicant run one after
the other and the second finds the decision already enrolled (409).

Documents are copied last. `copy_file` cleans up only a copy whose own row failed, so
any exception raised inside this service after a copy deletes every copied object before
re-raising. A rollback after the service returns (the request's own transaction) can still
orphan the copies; `docs/deferred-work.md` records that.
"""

from __future__ import annotations

import datetime
import uuid
from dataclasses import dataclass

from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError

from apps.admissions.admission_decisions.services.common import (
    locked_application,
    locked_decision,
    move,
)
from apps.admissions.campaigns.services import lock_campaign_seats
from apps.admissions.models import (
    AdmissionDecision,
    Application,
    ApplicationDocument,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
    DocumentType,
    VerificationStatus,
)
from apps.school_organization.models import Campus, Section
from apps.student_management import uploads as student_uploads
from apps.student_management.guardians.services import create_guardian
from apps.student_management.models import Guardian, Student
from apps.student_management.services import (
    add_emergency_contact,
    add_student_document,
    assert_not_duplicate,
    create_student,
    enroll_student,
    link_guardian,
)
from core.api.exceptions import CodedAPIException, Conflict, DomainRuleViolation
from core.files.services import copy_file, discard_copies, servable_file

#: Admissions document type -> (student document type, fixed title or None) (D11).
#: None keeps the application document's title, else its type's label.
DOCUMENT_TYPE_MAP: dict[str, tuple[str, str | None]] = {
    DocumentType.BIRTH_CERTIFICATE: ("birth_certificate", None),
    DocumentType.PHOTO: ("photo_id", None),
    DocumentType.TRANSFER_CERTIFICATE: ("prior_transfer_certificate", None),
    DocumentType.REPORT_CARD: ("prior_report_card", None),
    DocumentType.ID_DOCUMENT: ("other", "Applicant ID document"),
    DocumentType.GUARDIAN_ID: ("other", "Guardian ID document"),
    DocumentType.OTHER: ("other", None),
}


@dataclass(frozen=True)
class NewGuardian:
    first_name: str
    last_name: str
    phone: str
    email: str


class OfferNotConfirmed(CodedAPIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "The applicant has not confirmed the offer yet."
    default_code = "offer_not_confirmed"


class DuplicateStudent(CodedAPIException):
    """Student-management's name + date-of-birth rule, as a 400 asking for the override."""

    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = (
        "A student with this name and date of birth already exists. "
        "Give a duplicate_override_reason to enroll anyway."
    )
    default_code = "duplicate_student"


class AlreadyEnrolled(CodedAPIException):
    """`meta` is `{enrolled_student_id}`, so a retry after a lost response can treat it as done."""

    status_code = status.HTTP_409_CONFLICT
    default_detail = "This applicant is already enrolled."
    default_code = "already_enrolled"


class DocumentUnavailable(CodedAPIException):
    """A verified document whose file can no longer be copied; `meta` names the document."""

    status_code = status.HTTP_409_CONFLICT
    default_code = "document_unavailable"


def enrollment_campus(application: Application, given: Campus | None) -> Campus:
    """The campus the student joins: the application's, else the campaign's, else ``given``.

    400 on `campus_id` when none of them names one, or when ``given`` differs from the
    campus the application or campaign already fixes.
    """
    fixed = application.campus or application.admission_campaign.campus
    if fixed is None:
        if given is None:
            raise ValidationError({"campus_id": "Choose the campus the student joins."})
        return given
    if given is not None and given.pk != fixed.pk:
        raise ValidationError({"campus_id": "The application is already for another campus."})
    return fixed


def _assert_can_enroll(decision: AdmissionDecision, application: Application) -> None:
    if decision.status != DecisionStatus.APPROVED or decision.decision != DecisionOutcome.ACCEPTED:
        raise Conflict("Only an approved accept can be enrolled.")
    if decision.enrolled_student_id is not None:
        raise AlreadyEnrolled(meta={"enrolled_student_id": str(decision.enrolled_student_id)})
    if decision.offer_confirmed_at is None:
        raise OfferNotConfirmed()
    if application.status != ApplicationStatus.ACCEPTED:
        raise Conflict(f"The application is {application.status}, not accepted.")


def _assert_section(section: Section, *, application: Application, campus: Campus) -> None:
    if section.deleted_at is not None or not section.is_active:
        raise ValidationError({"section_id": "This section is no longer active."})
    if section.school_class_id != application.school_class_id:
        raise ValidationError({"section_id": "The section is not in the applicant's class."})
    if section.campus_id != campus.pk:
        raise ValidationError({"section_id": "The section is on another campus."})


def _verified_documents(application: Application) -> list[ApplicationDocument]:
    return list(
        ApplicationDocument.objects.alive()
        .filter(application=application, verification_status=VerificationStatus.VERIFIED)
        .select_related("file")
        .order_by("created_at")
    )


def _assert_documents_servable(documents: list[ApplicationDocument]) -> None:
    """409 `document_unavailable` before any write, rather than a 500 from `copy_file`."""
    labels = dict(DocumentType.choices)
    for document in documents:
        if servable_file(document.file) is None:
            label = document.title or labels[document.document_type]
            raise DocumentUnavailable(
                f"The verified document '{label}' has no usable file. "
                "Reject it or upload it again before enrolling.",
                meta={"document_id": str(document.pk), "document_type": document.document_type},
            )


def _copy_documents(
    *,
    documents: list[ApplicationDocument],
    student: Student,
    copied_keys: list[str],
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> None:
    labels = dict(DocumentType.choices)
    for document in documents:
        student_type, fixed_title = DOCUMENT_TYPE_MAP[document.document_type]
        title = fixed_title or document.title or labels[document.document_type]
        copy = copy_file(
            source=document.file, purpose=student_uploads.STUDENT_DOCUMENT.key, actor_id=actor_id
        )
        copied_keys.append(copy.storage_key)
        add_student_document(
            student=student,
            file=copy,
            document_type=student_type,
            title=title,
            actor_id=actor_id,
            tenant_id=tenant_id,
        )


@transaction.atomic
def enroll_applicant(
    *,
    decision: AdmissionDecision,
    first_name: str,
    last_name: str,
    gender: str,
    campus: Campus,
    section: Section,
    admission_date: datetime.date,
    relationship: str,
    guardian: Guardian | None,
    new_guardian: NewGuardian | None,
    roll_number: str | None = None,
    duplicate_override_reason: str | None = None,
    capacity_override_reason: str | None = None,
    actor_has_capacity_override: bool = False,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> Student:
    """Run D11's six steps for an approved, confirmed accept; returns the new student.

    409 unless the decision is an approved accept on an `accepted` application; 409
    `already_enrolled` (naming the student) once enrolled, `offer_not_confirmed` before the
    applicant confirms, and `document_unavailable` when a verified document's file is not
    ready or is deleted, all before any write. Exactly
    one of ``guardian`` and ``new_guardian`` (400 otherwise). A name + date-of-birth
    match is a 400 `duplicate_student` unless a ``duplicate_override_reason`` is given.
    """
    if (guardian is None) == (new_guardian is None):
        raise ValidationError({"guardian_id": "Choose an existing guardian or add a new one."})
    campaign_id = (
        Application.objects.filter(pk=decision.application_id)
        .values_list("admission_campaign_id", flat=True)
        .get()
    )
    lock_campaign_seats(campaign_id)
    application = locked_application(decision.application_id)
    decision = locked_decision(decision.pk)
    _assert_can_enroll(decision, application)
    _assert_section(section, application=application, campus=campus)
    documents = _verified_documents(application)
    _assert_documents_servable(documents)
    campaign = application.admission_campaign

    try:
        assert_not_duplicate(
            tenant_id=tenant_id,
            first_name=first_name,
            last_name=last_name,
            date_of_birth=application.applicant_dob,
            override_reason=duplicate_override_reason,
        )
    except DomainRuleViolation as exc:
        raise DuplicateStudent() from exc
    student = create_student(
        campus=campus,
        admission_date=admission_date,
        date_of_birth=application.applicant_dob,
        first_name=first_name,
        last_name=last_name,
        gender=gender,
        duplicate_override_reason=duplicate_override_reason,
        actor_id=actor_id,
        tenant_id=tenant_id,
    )
    if guardian is None:
        assert new_guardian is not None
        guardian = create_guardian(
            first_name=new_guardian.first_name,
            last_name=new_guardian.last_name,
            phone=new_guardian.phone,
            email=new_guardian.email or None,
            actor_id=actor_id,
            tenant_id=tenant_id,
        )
    link_guardian(
        student=student,
        guardian=guardian,
        relationship=relationship,
        is_primary=True,
        is_fee_responsible=True,
        actor_id=actor_id,
        tenant_id=tenant_id,
    )
    add_emergency_contact(
        student=student,
        name=f"{guardian.first_name} {guardian.last_name}".strip(),
        relationship=relationship,
        phone=guardian.phone,
        actor_id=actor_id,
        tenant_id=tenant_id,
    )
    enroll_student(
        student=student,
        academic_session=campaign.academic_session,
        school_class=application.school_class,
        section=section,
        enrollment_date=admission_date,
        roll_number=roll_number or None,
        capacity_override_reason=capacity_override_reason or None,
        actor_has_capacity_override=actor_has_capacity_override,
        actor_id=actor_id,
        tenant_id=tenant_id,
    )

    copied_keys: list[str] = []
    try:
        _copy_documents(
            documents=documents,
            student=student,
            copied_keys=copied_keys,
            actor_id=actor_id,
            tenant_id=tenant_id,
        )
        decision.enrolled_student = student
        decision.enrolled_at = timezone.now()
        decision.updated_by = actor_id
        decision.save(update_fields=["enrolled_student", "enrolled_at", "updated_by", "updated_at"])
        move(application, ApplicationStatus.ENROLLED, actor_id)
    except BaseException:
        # The rows roll back with this transaction; the copied objects would not.
        discard_copies(copied_keys)
        raise
    return student
