"""The values a document prints, read from the live student or staff record (decision 10).

A record field always comes from the record, never from the caller; only a `manual.*` field the
template declares may be typed. `document.date` is left out: it is the issue date, so rendering
fills it in.
"""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence

from apps.certificates_documents.merge.catalog import (
    DOCUMENT_DATE,
    DOCUMENT_PURPOSE,
    TENANT_NAME,
)
from apps.certificates_documents.merge.placeholders import MANUAL_KEY
from apps.certificates_documents.models import DocumentTemplate
from apps.school_organization.models import AcademicSession
from apps.staff_management.models import Staff
from apps.student_management.models import (
    EnrollmentStatus,
    Relationship,
    Student,
    StudentEnrollment,
    StudentGuardian,
    StudentTransfer,
    TransferStatus,
    TransferType,
)
from core.api.exceptions import DomainRuleViolation

MAX_MANUAL_LENGTH = 500

# The enrolment statuses of a student who has left the school.
LEAVER_STATUSES = frozenset(
    {
        EnrollmentStatus.WITHDRAWN,
        EnrollmentStatus.TRANSFERRED_OUT,
        EnrollmentStatus.GRADUATED,
    }
)


def resolve(
    *,
    template: DocumentTemplate,
    subject: Student | Staff | None,
    manual: Mapping[str, str],
    purpose: str = "",
) -> dict[str, str]:
    """`read_values`, refused with one 422 that names every required field with no value."""
    values = read_values(template=template, subject=subject, manual=manual, purpose=purpose)
    refuse_missing(missing_fields(template, values))
    return values


def read_values(
    *,
    template: DocumentTemplate,
    subject: Student | Staff | None,
    manual: Mapping[str, str],
    purpose: str = "",
) -> dict[str, str]:
    """A value, blank if there is none, for every key declared except `document.date`."""
    declared = _declared(template)
    typed = {field["key"] for field in declared if MANUAL_KEY.fullmatch(field["key"])}
    _assert_manual_is_valid(manual, typed)

    known = {
        **_record_values(subject),
        TENANT_NAME: template.tenant.name,
        DOCUMENT_PURPOSE: purpose,
        **manual,
    }
    return {field["key"]: (known.get(field["key"]) or "").strip() for field in declared}


def missing_fields(template: DocumentTemplate, values: Mapping[str, str]) -> dict[str, str]:
    """A message for each required field that ``values`` leaves blank, keyed by the field."""
    return {
        field["key"]: f"{field.get('label') or field['key']} has no value."
        for field in _declared(template)
        if field.get("required", True) and not values.get(field["key"])
    }


def refuse_missing(missing: Mapping[str, str]) -> None:
    """422 for the fields of `missing_fields`, each named as the request body names it."""
    if missing:
        raise DomainRuleViolation(
            {
                "purpose" if key == DOCUMENT_PURPOSE else key: message
                for key, message in missing.items()
            }
        )


def requester_fields(template: DocumentTemplate) -> list[dict]:
    """The manual fields a student or guardian may fill in on their own request."""
    return [
        field
        for field in template.merge_fields
        if field.get("requester_may_fill") and MANUAL_KEY.fullmatch(field["key"])
    ]


def current_or_last_enrolment(student: Student) -> StudentEnrollment | None:
    """The active enrolment, else the latest one: what a certificate describes the student by."""
    return current_or_last_enrolments([student.pk]).get(student.pk)


def current_or_last_enrolments(
    student_ids: Collection[uuid.UUID],
) -> dict[uuid.UUID, StudentEnrollment]:
    """The same for several students, in one query. A student never enrolled is absent."""
    rows = (
        StudentEnrollment.objects.alive()
        .filter(student__in=student_ids)
        .select_related("academic_session", "school_class", "section")
        .order_by("-enrollment_date", "-created_at")
    )
    of_student: defaultdict[uuid.UUID, list[StudentEnrollment]] = defaultdict(list)
    for row in rows:
        of_student[row.student_id].append(row)
    return {pk: _active_or_latest(enrolments) for pk, enrolments in of_student.items()}


def _active_or_latest(latest_first: Sequence[StudentEnrollment]) -> StudentEnrollment:
    active = (row for row in latest_first if row.status == EnrollmentStatus.ACTIVE)
    return next(active, latest_first[0])


def _declared(template: DocumentTemplate) -> list[dict]:
    return [field for field in template.merge_fields if field["key"] != DOCUMENT_DATE]


def _assert_manual_is_valid(manual: Mapping[str, str], typed: set[str]) -> None:
    unknown = sorted(set(manual) - typed)
    if unknown:
        raise DomainRuleViolation(
            {"manual": f"The template has no such manual field: {', '.join(unknown)}."}
        )
    too_long = {
        key: f"Use at most {MAX_MANUAL_LENGTH} characters."
        for key, value in manual.items()
        if len(value) > MAX_MANUAL_LENGTH
    }
    if too_long:
        raise DomainRuleViolation(too_long)


def _record_values(subject: Student | Staff | None) -> dict[str, str]:
    if isinstance(subject, Student):
        return _student_values(subject)
    if isinstance(subject, Staff):
        return _staff_values(subject)
    return {"session.name": _current_session_name()}


def _student_values(student: Student) -> dict[str, str]:
    enrolment = current_or_last_enrolment(student)
    parents = _parent_names(student)
    values = {
        "student.full_name": student.full_name,
        "student.admission_no": student.admission_number,
        "student.date_of_birth": _iso(student.date_of_birth),
        "student.gender": student.get_gender_display(),
        "student.father_name": parents.get(Relationship.FATHER, ""),
        "student.mother_name": parents.get(Relationship.MOTHER, ""),
        "student.admission_date": _iso(student.admission_date),
        "student.leaving_date": _iso(_leaving_date(student, enrolment)),
        "campus.name": student.campus.name,
    }
    if enrolment is not None:
        values |= {
            "student.class_name": enrolment.school_class.name,
            "student.section_name": enrolment.section.name,
            "student.roll_no": enrolment.roll_number or "",
            "session.name": enrolment.academic_session.name,
        }
    return values


def _staff_values(staff: Staff) -> dict[str, str]:
    return {
        "staff.full_name": staff.full_name,
        "staff.employee_number": staff.employee_number,
        "staff.designation": staff.designation.name if staff.designation else "",
        "staff.department": staff.department.name if staff.department else "",
        "staff.joining_date": _iso(staff.joining_date),
        "staff.exit_date": _iso(staff.exit_date),
        "staff.employment_type": staff.get_employment_type_display(),
        "session.name": _current_session_name(),
        "campus.name": staff.campus.name,
    }


def _parent_names(student: Student) -> dict[str, str]:
    """Father's and mother's names from live links only; the primary guardian wins a tie."""
    links = (
        StudentGuardian.objects.alive()
        .filter(
            student=student,
            guardian__deleted_at__isnull=True,
            relationship__in=[Relationship.FATHER, Relationship.MOTHER],
        )
        .select_related("guardian")
        .order_by("-is_primary", "created_at", "id")
    )
    names: dict[str, str] = {}
    for link in links:
        guardian = link.guardian
        names.setdefault(link.relationship, f"{guardian.first_name} {guardian.last_name}")
    return names


def _leaving_date(student: Student, enrolment: StudentEnrollment | None) -> datetime.date | None:
    """None while the student is enrolled: an earlier transfer is not when they left."""
    if enrolment is not None:
        if enrolment.status not in LEAVER_STATUSES:
            return None
        if enrolment.end_date is not None:
            return enrolment.end_date
    return (
        StudentTransfer.objects.alive()
        .filter(
            student=student,
            transfer_type=TransferType.OUTGOING,
            status=TransferStatus.COMPLETED,
        )
        .order_by("-effective_date")
        .values_list("effective_date", flat=True)
        .first()
    )


def current_session() -> AcademicSession | None:
    return AcademicSession.objects.alive().filter(is_current=True).first()


def _current_session_name() -> str:
    session = current_session()
    return session.name if session else ""


def _iso(value: datetime.date | None) -> str:
    return "" if value is None else value.isoformat()
