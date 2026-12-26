"""Whether a student or staff member may be given a certificate, whoever asks for it."""

from __future__ import annotations

from apps.certificates_documents.merge.resolve import LEAVER_STATUSES, current_or_last_enrolment
from apps.certificates_documents.models import (
    HOLDS_THE_SESSION,
    DocumentTemplate,
    IssuedCertificate,
    TemplateCategory,
)
from apps.certificates_documents.settings.services import certificate_settings
from apps.fees_finance.services import student_dues
from apps.staff_management.models import Staff
from apps.student_management.models import Student, StudentEnrollment
from core.api.exceptions import DomainRuleViolation
from core.tenancy.features import is_feature_enabled

FEES_FEATURE = "module.fees_finance"

STILL_ENROLLED = "Only a student who withdrew, transferred out or graduated can be given this."
UNPAID_DUES = "This student has unpaid fees, so a transfer certificate cannot be prepared."
ALREADY_ISSUED = "This student already has one for this session. Issue a duplicate of it instead."


class AlreadyIssuedThisSession(DomainRuleViolation):
    """Its own type, so the portal can answer a family in other words."""


def assert_subject_eligible(template: DocumentTemplate, subject: Student | Staff | None) -> None:
    """Decisions 12 and 13. Run when a draft is made, submitted and issued: the record can change.

    Only a student's certificate has rules; a letter to staff has none.
    """
    if not isinstance(subject, Student):
        return
    enrolment = current_or_last_enrolment(subject)
    if template.category == TemplateCategory.TRANSFER_CERTIFICATE:
        _assert_has_left(enrolment)
        _assert_no_dues(subject)
    if template.one_per_session:
        _assert_none_this_session(template, subject, enrolment)


def _assert_has_left(enrolment: StudentEnrollment | None) -> None:
    """An active enrolment is picked before any other, so one check covers both conditions."""
    if enrolment is None or enrolment.status not in LEAVER_STATUSES:
        raise DomainRuleViolation({"student_id": STILL_ENROLLED})


def _assert_no_dues(student: Student) -> None:
    if not certificate_settings().tc_requires_clear_dues:
        return
    if not is_feature_enabled(FEES_FEATURE, tenant_id=student.tenant_id):
        return
    if student_dues(student_id=student.pk) > 0:
        raise DomainRuleViolation({"student_id": UNPAID_DUES})


def _assert_none_this_session(
    template: DocumentTemplate, student: Student, enrolment: StudentEnrollment | None
) -> None:
    """The same rows the two one-active constraints cover, so neither refuses what this allows."""
    issued = IssuedCertificate.objects.alive().filter(
        HOLDS_THE_SESSION,
        student=student,
        certificate_type=template.category,
        # A student never enrolled has no session, and two such certificates still collide.
        academic_session_id=enrolment.academic_session_id if enrolment else None,
    )
    if template.category == TemplateCategory.CUSTOM:
        issued = issued.filter(template_code=template.code)
    if issued.exists():
        raise AlreadyIssuedThisSession({"student_id": ALREADY_ISSUED})
