"""Business rules for the student-management module.

Views stay thin: everything here is a rule from
docs/03-modules/student-management.md §6 (sub-features) and §11
(validations). Keeping it out of serializers means the same rules apply to the
API, the bulk importer, and any Celery job, none of which go through a
serializer.
"""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Iterable, Mapping
from collections.abc import Set as AbstractSet
from datetime import date
from typing import Any

from django.db import DataError, IntegrityError, connection, transaction
from django.db.models import Exists, F, Field, OrderBy, OuterRef, QuerySet, Subquery
from django.db.models.functions import Length
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.school_organization.models import Campus, Section
from apps.school_organization.services import assert_section_capacity, assert_session_writable
from apps.student_management import exit_hooks, uploads
from apps.student_management.models import (
    EmergencyContact,
    EnrollmentStatus,
    Gender,
    Guardian,
    Student,
    StudentDocument,
    StudentEnrollment,
    StudentGuardian,
    StudentStatus,
    StudentTransfer,
    TransferStatus,
    TransferType,
)
from apps.student_management.portal_accounts.services import (
    sync_portal_account,
    sync_student_portal_accounts,
)
from core.api.exceptions import Conflict, DomainRuleViolation
from core.exports.tabular import spreadsheet_safe_row
from core.files.services import assert_file_usable
from core.imports.tabular import ROW_NUMBER_KEY
from core.rbac.models import User
from core.rbac.permissions import ScopeKwargs
from core.tenancy import number_patterns
from core.tenancy.context import tenant_atomic
from core.tenancy.quotas import QuotaExceeded, check_quota
from core.tenancy.sequences import advance_past, allocate_number

# `StudentViewSet`'s record-scope settings, declared once: the viewset sets its
# `scope_*` attributes from these, and every other read of a student row (a nested
# parent, the medical-notes check, another app's student lookup) passes them on.
# `own_field` is the fallback; `Student.filter_owned_by_user` takes precedence.
STUDENT_SCOPE: ScopeKwargs = {
    "own_field": "user_id",
    "campus_field": "campus_id",
    "campus_allows_null": False,
}

# The names an admission-number pattern may use besides `seq`.
_PATTERN_TOKENS = ("campus", "year")

_DEFAULT_PATTERN = "{year}-{seq:04d}"

_ADMISSION_NUMBER_SCOPE = "admission_number"


def enrollment_roll_order() -> tuple[OrderBy | str, ...]:
    """`order_by` arguments for a `StudentEnrollment` class list, in the order a teacher reads it.

    Roll number first, shorter first because it is text ("2" before "10"), unnumbered
    students last; then name; then the student id, so ties are total (L46).
    """
    return (
        Length("roll_number").asc(nulls_last=True),
        F("roll_number").asc(nulls_last=True),
        "student__first_name",
        "student__last_name",
        "student_id",
    )


def assert_pattern_tokens_valid(pattern: str) -> None:
    """Reject a pattern containing a `{...}` block that isn't a known token."""
    number_patterns.assert_pattern_is_valid(
        pattern, field="admission_number_pattern", tokens=_PATTERN_TOKENS, require_seq=False
    )


def _pattern_values(*, campus_code: str, admission_date: date) -> dict[str, str]:
    return {"campus": campus_code, "year": str(admission_date.year)}


def admission_number_series(*, pattern: str, campus_code: str, admission_date: date) -> str:
    """The counter's series key (`number_patterns.series_for`)."""
    return number_patterns.series_for(
        pattern, values=_pattern_values(campus_code=campus_code, admission_date=admission_date)
    )


def render_admission_number(
    *, pattern: str, campus_code: str, admission_date: date, sequence: int
) -> str:
    return number_patterns.render(
        pattern,
        values=_pattern_values(campus_code=campus_code, admission_date=admission_date),
        sequence=sequence,
    )


def _admission_number_pattern(tenant_id: uuid.UUID) -> str:
    configured = _tenant_settings(tenant_id).get("admission_number_pattern") or ""
    pattern = configured.strip() or _DEFAULT_PATTERN
    assert_pattern_tokens_valid(pattern)
    return pattern


@transaction.atomic
def allocate_admission_number(
    *,
    campus,
    admission_date: date,
    tenant_id: uuid.UUID,
    reserved_numbers: AbstractSet[str] = frozenset(),
) -> str:
    """Generate and reserve the next admission number for ``campus``/``admission_date``.

    Must run inside the same transaction as the Student insert — allocate_number
    asserts this — so a create that fails afterward does not burn the number
    (module doc §6: "sequence gaps never reused" reads as "never reused *once
    committed*"; a rolled-back allocation was never issued).

    A number any student holds, deleted ones included, or that is in ``reserved_numbers``
    (upper case) is never issued: the counter jumps past the highest one in its series.
    """
    pattern = _admission_number_pattern(tenant_id)
    values = _pattern_values(campus_code=campus.code, admission_date=admission_date)
    series = admission_number_series(
        pattern=pattern, campus_code=campus.code, admission_date=admission_date
    )

    def allocate(at_least: int = 1) -> str:
        sequence = allocate_number(
            scope=_ADMISSION_NUMBER_SCOPE, series=series, tenant_id=tenant_id, at_least=at_least
        )
        return render_admission_number(
            pattern=pattern,
            campus_code=campus.code,
            admission_date=admission_date,
            sequence=sequence,
        )

    number = allocate()
    taken = Student.objects.filter(admission_number__iexact=number).exists()
    around = number_patterns.affixes(pattern, values=values)
    # A pattern without one {seq} has no next number to move to; the unique constraint refuses it.
    if around is None or not (taken or number.upper() in reserved_numbers):
        return number

    prefix, suffix = around
    issued = Student.objects.filter(
        admission_number__istartswith=prefix, admission_number__iendswith=suffix
    ).values_list("admission_number", flat=True)
    sequences = (
        number_patterns.sequence_in(pattern, values=values, number=used)
        for used in (*issued, *reserved_numbers)
    )
    return allocate(at_least=max(sequence or 0 for sequence in sequences) + 1)


def _claim_typed_admission_number(
    number: str, *, campus, admission_date: date, tenant_id: uuid.UUID
) -> None:
    """Refuse a typed number a current student holds, and keep automatic numbers past it."""
    pattern = _admission_number_pattern(tenant_id)
    values = _pattern_values(campus_code=campus.code, admission_date=admission_date)
    sequence = number_patterns.sequence_in(pattern, values=values, number=number)
    if sequence is not None:
        # First, so its row lock is held when the number is looked up.
        advance_past(
            scope=_ADMISSION_NUMBER_SCOPE,
            series=admission_number_series(
                pattern=pattern, campus_code=campus.code, admission_date=admission_date
            ),
            tenant_id=tenant_id,
            value=sequence,
        )
    if Student.objects.alive().filter(admission_number__iexact=number).exists():
        raise DomainRuleViolation({"admission_number": "This admission number is already in use."})


def _tenant_settings(tenant_id: uuid.UUID) -> dict:
    from core.tenancy.models import TenantSettings

    row = TenantSettings.all_tenants.filter(tenant_id=tenant_id).first()
    return (row.academic or {}) if row else {}


def duplicate_candidates(*, first_name: str, last_name: str, date_of_birth: date):
    """Students matching on (first_name, last_name, date_of_birth), case-insensitive.

    Exact match. The module doc §6 names a fuzzy name+DOB+guardian-phone match as
    the eventual target, but `POST /students` takes no guardian payload — a
    student is created standalone and guardians are linked afterward via
    `POST /students/{id}/guardians` (this PR) — so there is no guardian phone
    available at the point this check runs. The admissions handoff (Tier 6,
    §7.1), which creates student+guardians together, is the natural place to
    add the guardian-phone signal; conservative exact matching is what ships
    until that caller exists, per §19's note on conservative defaults.
    """
    return Student.objects.alive().filter(
        first_name__iexact=first_name, last_name__iexact=last_name, date_of_birth=date_of_birth
    )


def _duplicate_check_lock_key(
    *, tenant_id: uuid.UUID, first_name: str, last_name: str, date_of_birth: date
) -> int:
    """A stable bigint key for pg_advisory_xact_lock, one per (tenant, name, DOB).

    Not a DB unique constraint: assert_not_duplicate is deliberately advisory —
    override_reason lets a caller bypass it for a legitimate case (twins), which
    a hard constraint can't conditionally honor — so the concurrency fix has to
    be a lock, not a constraint. Session-scoped pg_advisory_lock is prohibited
    under this codebase's PgBouncer transaction-pooling mode (see
    docs/02-architecture/database-architecture.md §1.1); pg_advisory_xact_lock
    is transaction-scoped and auto-releases at commit/rollback, so it fits.
    """
    digest = hashlib.sha256(
        f"{tenant_id}:{first_name.lower()}:{last_name.lower()}:{date_of_birth.isoformat()}".encode()
    ).digest()
    # Postgres advisory lock keys are signed 64-bit ints; interpret the first 8
    # bytes as signed so every digest maps to a valid key.
    return int.from_bytes(digest[:8], byteorder="big", signed=True)


def assert_not_duplicate(
    *,
    tenant_id: uuid.UUID,
    first_name: str,
    last_name: str,
    date_of_birth: date,
    override_reason: str | None = None,
) -> None:
    if override_reason:
        return
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(%s)",
            [
                _duplicate_check_lock_key(
                    tenant_id=tenant_id,
                    first_name=first_name,
                    last_name=last_name,
                    date_of_birth=date_of_birth,
                )
            ],
        )
    duplicate = duplicate_candidates(
        first_name=first_name, last_name=last_name, date_of_birth=date_of_birth
    ).first()
    if duplicate is not None:
        raise DomainRuleViolation(
            {
                "non_field": (
                    f"A student named '{first_name} {last_name}' with the same date of "
                    f"birth already exists (admission number {duplicate.admission_number}). "
                    "Pass an override reason to create anyway."
                )
            }
        )


def assert_admission_number_immutable(*, instance: Student, new_value: str | None) -> None:
    if new_value is not None and new_value != instance.admission_number:
        raise DomainRuleViolation(
            {"admission_number": "admission_number is immutable after creation."}
        )


@transaction.atomic
def create_student(
    *,
    campus,
    admission_date: date,
    date_of_birth: date,
    first_name: str,
    last_name: str,
    gender: str,
    house=None,
    preferred_name: str | None = None,
    photo_file=None,
    blood_group: str | None = None,
    nationality: str | None = None,
    religion: str | None = None,
    previous_school: str | None = None,
    medical_notes: str | None = None,
    address: dict | None = None,
    custom_fields: dict | None = None,
    duplicate_override_reason: str | None = None,
    admission_number: str | None = None,
    reserved_numbers: AbstractSet[str] = frozenset(),
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> Student:
    """Create a student, allocating its admission number in the same transaction.

    ``admission_number`` keeps the number an existing student already has. ``reserved_numbers``
    (upper case) are those an import will give to later rows, never issued here.

    The order matters: duplicate check -> plan quota -> number allocation -> insert. Number
    allocation happens last among the checks so a rejected create never consumes a
    sequence value.
    """
    assert_not_duplicate(
        tenant_id=tenant_id,
        first_name=first_name,
        last_name=last_name,
        date_of_birth=date_of_birth,
        override_reason=duplicate_override_reason,
    )
    if photo_file is not None:
        assert_file_usable(file=photo_file, purpose=uploads.STUDENT_PHOTO.key)
    # Last check before the number: a refused create consumes no sequence value.
    check_quota(tenant_id, "students")

    if admission_number is None:
        admission_number = allocate_admission_number(
            campus=campus,
            admission_date=admission_date,
            tenant_id=tenant_id,
            reserved_numbers=reserved_numbers,
        )
    else:
        _claim_typed_admission_number(
            admission_number, campus=campus, admission_date=admission_date, tenant_id=tenant_id
        )

    return Student.objects.create(
        tenant_id=tenant_id,
        admission_number=admission_number,
        first_name=first_name,
        last_name=last_name,
        preferred_name=preferred_name,
        date_of_birth=date_of_birth,
        gender=gender,
        photo_file=photo_file,
        campus=campus,
        house=house,
        admission_date=admission_date,
        blood_group=blood_group,
        nationality=nationality,
        religion=religion,
        previous_school=previous_school,
        medical_notes=medical_notes,
        address=address,
        custom_fields=custom_fields or {},
        created_by=actor_id,
        updated_by=actor_id,
    )


@transaction.atomic
def link_guardian(
    *,
    student: Student,
    guardian: Guardian,
    relationship: str,
    is_primary: bool = False,
    is_fee_responsible: bool = False,
    can_pick_up: bool = True,
    receives_communications: bool = True,
    has_portal_access: bool = True,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> StudentGuardian:
    """Link a guardian to a student. Demotes any incumbent primary first — see

    set_primary_guardian's docstring for why that ordering is load-bearing.
    """
    if is_primary:
        _demote_primary_guardian(student=student, actor_id=actor_id)

    return StudentGuardian.objects.create(
        tenant_id=tenant_id,
        student=student,
        guardian=guardian,
        relationship=relationship,
        is_primary=is_primary,
        is_fee_responsible=is_fee_responsible,
        can_pick_up=can_pick_up,
        receives_communications=receives_communications,
        has_portal_access=has_portal_access,
        created_by=actor_id,
        updated_by=actor_id,
    )


def _demote_primary_guardian(*, student: Student, actor_id: uuid.UUID) -> None:
    StudentGuardian.objects.alive().filter(student=student, is_primary=True).update(
        is_primary=False, updated_by=actor_id
    )


@transaction.atomic
def set_primary_guardian(
    *, student: Student, link: StudentGuardian, actor_id: uuid.UUID
) -> StudentGuardian:
    """Promote `link` to primary, demoting the incumbent first.

    Must demote before promoting: the partial unique index
    (`student_guardians_one_primary_per_student`) is checked per statement, so
    writing two primaries and fixing it up afterwards raises instead of
    succeeding — the same trap school_organization's `clear_primary_campus`
    documents.
    """
    _demote_primary_guardian(student=student, actor_id=actor_id)
    link.is_primary = True
    link.updated_by = actor_id
    link.save(update_fields=["is_primary", "updated_by", "updated_at"])
    return link


@transaction.atomic
def update_guardian_link(
    *, link: StudentGuardian, changes: Mapping[str, object], actor_id: uuid.UUID
) -> StudentGuardian:
    """`PATCH /student-guardians/{id}`: apply the flag changes, then re-check portal access.

    Promoting to primary goes through `set_primary_guardian` first (the partial unique
    index allows one primary). Turning `has_portal_access` off, or moving the link to
    another guardian, may end the original guardian's last portal-enabled link, so that
    guardian's account is re-checked in the same transaction.
    """
    previous_user_id = link.guardian.user_id
    remaining = dict(changes)
    if remaining.get("is_primary"):
        del remaining["is_primary"]
        link = set_primary_guardian(student=link.student, link=link, actor_id=actor_id)
    if remaining:
        for field, value in remaining.items():
            setattr(link, field, value)
        link.updated_by = actor_id
        link.save(update_fields=[*remaining.keys(), "updated_by", "updated_at"])
    if changes.get("has_portal_access") is False or "guardian" in changes:
        sync_portal_account(previous_user_id, actor_id=actor_id)
    return link


def portal_guardian_user_ids_by_student(
    student_ids: Iterable[uuid.UUID],
) -> dict[uuid.UUID, list[uuid.UUID]]:
    """The accounts of the guardians who may use the portal, by student, in one query.

    A student with none is absent.
    """
    accounts: dict[uuid.UUID, list[uuid.UUID]] = {}
    links = (
        StudentGuardian.objects.alive()
        .filter(
            student_id__in=student_ids,
            has_portal_access=True,
            guardian__deleted_at__isnull=True,
            guardian__user_id__isnull=False,
        )
        .values_list("student_id", "guardian__user_id")
    )
    for student_id, user_id in links:
        accounts.setdefault(student_id, []).append(user_id)
    return accounts


def add_emergency_contact(
    *,
    student: Student,
    name: str,
    relationship: str,
    phone: str,
    alt_phone: str | None = None,
    priority: int = 1,
    notes: str | None = None,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> EmergencyContact:
    return EmergencyContact.objects.create(
        tenant_id=tenant_id,
        student=student,
        name=name,
        relationship=relationship,
        phone=phone,
        alt_phone=alt_phone,
        priority=priority,
        notes=notes,
        created_by=actor_id,
        updated_by=actor_id,
    )


def _document_type_allowed(*, document_type: str, tenant_id: uuid.UUID) -> bool:
    from apps.student_management.models import DEFAULT_DOCUMENT_TYPES

    extra = _tenant_settings(tenant_id).get("student_document_types") or []
    return document_type in DEFAULT_DOCUMENT_TYPES or document_type in extra


def assert_document_type_allowed(*, document_type: str, tenant_id: uuid.UUID) -> None:
    if not _document_type_allowed(document_type=document_type, tenant_id=tenant_id):
        raise DomainRuleViolation(
            {"document_type": f"'{document_type}' is not a recognised document type."}
        )


@transaction.atomic
def add_student_document(
    *,
    student: Student,
    file,
    document_type: str,
    title: str,
    notes: str | None = None,
    expires_at=None,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> StudentDocument:
    assert_document_type_allowed(document_type=document_type, tenant_id=tenant_id)
    assert_file_usable(file=file, purpose=uploads.STUDENT_DOCUMENT.key)

    return StudentDocument.objects.create(
        tenant_id=tenant_id,
        student=student,
        file=file,
        document_type=document_type,
        title=title,
        notes=notes,
        expires_at=expires_at,
        created_by=actor_id,
        updated_by=actor_id,
    )


@transaction.atomic
def verify_document(
    *, document: StudentDocument, decision: str, actor_id: uuid.UUID
) -> StudentDocument:
    """Accept or reject a document. `decision` is 'verified' or 'rejected'.

    Rejects re-verifying an already-decided document rather than silently
    overwriting a prior verifier — a correction is a new decision an operator
    should make deliberately, not a side effect of clicking the button twice.
    """
    if document.verification_status != "pending":
        raise Conflict(f"This document was already {document.verification_status}.")

    document.verification_status = decision
    document.verified_by = actor_id
    document.verified_at = timezone.now()
    document.updated_by = actor_id
    document.save(
        update_fields=[
            "verification_status",
            "verified_by",
            "verified_at",
            "updated_by",
            "updated_at",
        ]
    )
    return document


def lock_student(student_id: uuid.UUID) -> Student | None:
    """The live student row, locked until the caller's transaction ends; None if there is none.

    `no_key`: nobody deletes the row or changes its id, and a plain FOR UPDATE would block every
    insert that references the student.
    """
    return Student.objects.alive().select_for_update(no_key=True).filter(pk=student_id).first()


def lock_loaded_student(student: Student) -> None:
    """Lock `student`'s row as `lock_student` does and reload it; 404 if deleted."""
    try:
        student.refresh_from_db(
            from_queryset=Student.objects.alive().select_for_update(no_key=True)
        )
    except Student.DoesNotExist as missing:
        raise NotFound("This student's record no longer exists.") from missing


def assert_student_active(student: Student) -> None:
    if student.status != StudentStatus.ACTIVE:
        raise DomainRuleViolation({"non_field": f"Student is {student.status}, not active."})


def assert_section_belongs_to_class(*, section: Section, school_class) -> None:
    if section.school_class_id != school_class.pk:
        raise DomainRuleViolation({"section_id": "Section does not belong to the given class."})


def assert_date_in_session(*, session, enrollment_date: date) -> None:
    if not (session.start_date <= enrollment_date <= session.end_date):
        raise DomainRuleViolation(
            {"enrollment_date": "Date falls outside the academic session's window."}
        )


def assert_enrollment_prerequisites(student: Student) -> None:
    """Module doc §11: enrolling requires at least one guardian and one emergency contact."""
    if not StudentGuardian.objects.alive().filter(student=student).exists():
        raise DomainRuleViolation(
            {"non_field": "Student needs at least one guardian before enrolling."}
        )
    if not EmergencyContact.objects.alive().filter(student=student).exists():
        raise DomainRuleViolation(
            {"non_field": "Student needs at least one emergency contact before enrolling."}
        )


def active_enrollment(student: Student) -> StudentEnrollment | None:
    return (
        StudentEnrollment.objects.alive()
        .filter(student=student, status=EnrollmentStatus.ACTIVE)
        .first()
    )


def with_active_class(queryset: QuerySet[Any], *, student_ref: str) -> QuerySet[Any]:
    """Annotate `active_class_id` and `active_class_name`, the class each row's student is in now.

    `student_ref` is the path to the student's id. Both are null for a row with no student, or
    one with no active enrollment.
    """
    # The enrollment `active_enrollment` returns.
    enrollments = (
        StudentEnrollment.objects.alive()
        .filter(student_id=OuterRef(student_ref), status=EnrollmentStatus.ACTIVE)
        .order_by("-enrollment_date", "pk")
    )
    return queryset.annotate(
        active_class_id=Subquery(enrollments.values("school_class_id")[:1]),
        active_class_name=Subquery(enrollments.values("school_class__name")[:1]),
    )


def active_students() -> QuerySet[Any]:
    """Students in a class now, with `with_active_class`'s annotations.

    A graduate's own status stays `active`, so the status alone is not enough. The caller
    applies record scope.
    """
    students = Student.objects.alive().filter(status=StudentStatus.ACTIVE)
    return with_active_class(students, student_ref="pk").filter(active_class_id__isnull=False)


def portal_guardian_links(students: QuerySet[Any]) -> QuerySet[Any]:
    """The links through which a guardian of these students can sign in to the portal now.

    Their account exists, is active and is not deleted. An invitation creates it inactive, so a
    guardian is included from when they accept.
    Each has `active_class_id`, the student's class now, and `last_login`, when the guardian
    last signed in: null if not since sign-ins were first recorded.
    """
    accounts = User.objects.filter(
        pk=OuterRef("guardian__user_id"), is_active=True, deleted_at__isnull=True
    )
    links = StudentGuardian.objects.alive().filter(
        Exists(accounts),
        student__in=students.values("pk"),
        has_portal_access=True,
        guardian__deleted_at__isnull=True,
    )
    return with_active_class(links, student_ref="student_id").annotate(
        last_login=Subquery(accounts.values("last_login")[:1])
    )


def _assert_capacity(
    *,
    section: Section,
    exclude_enrollment_id=None,
    capacity_override_reason,
    actor_has_capacity_override,
) -> None:
    """Lock ``section``, count its active occupants, and enforce capacity — or

    require both a reason and the override permission to skip that check
    (module doc §11: "override requires school_admin + reason, audited").
    """
    locked_section = Section.objects.select_for_update().get(pk=section.pk)
    occupied_qs = StudentEnrollment.objects.alive().filter(
        section=locked_section, status=EnrollmentStatus.ACTIVE
    )
    if exclude_enrollment_id is not None:
        occupied_qs = occupied_qs.exclude(pk=exclude_enrollment_id)
    occupied = occupied_qs.count()

    if capacity_override_reason:
        if not actor_has_capacity_override:
            raise DomainRuleViolation(
                {
                    "capacity_override_reason": (
                        "Only an admin holding students.student.update may override "
                        "section capacity."
                    )
                }
            )
    else:
        assert_section_capacity(locked_section, occupied=occupied)


@transaction.atomic
def enroll_student(
    *,
    student: Student,
    academic_session,
    school_class,
    section: Section,
    enrollment_date: date,
    roll_number: str | None = None,
    capacity_override_reason: str | None = None,
    actor_has_capacity_override: bool = False,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> StudentEnrollment:
    """Enroll ``student`` into a session/class/section (module doc §7.1, §11).

    Ordering matters: session-writable -> lock the student -> student-active -> prerequisites
    (>=1 guardian, >=1 emergency contact) -> section-belongs-to-class ->
    date-in-session -> lock the section row -> count active occupants under
    that lock -> capacity check -> create. Locking after the cheap checks and
    before the expensive count is what makes the capacity check race-safe
    under concurrent enrollments into the same section.
    """
    assert_session_writable(academic_session)
    # Before the section: a transfer locks the student, then the section.
    lock_loaded_student(student)
    assert_student_active(student)
    assert_enrollment_prerequisites(student)
    assert_section_belongs_to_class(section=section, school_class=school_class)
    assert_date_in_session(session=academic_session, enrollment_date=enrollment_date)
    _assert_capacity(
        section=section,
        capacity_override_reason=capacity_override_reason,
        actor_has_capacity_override=actor_has_capacity_override,
    )

    return StudentEnrollment.objects.create(
        tenant_id=tenant_id,
        student=student,
        academic_session=academic_session,
        school_class=school_class,
        section=section,
        roll_number=roll_number,
        enrollment_date=enrollment_date,
        status=EnrollmentStatus.ACTIVE,
        created_by=actor_id,
        updated_by=actor_id,
    )


@transaction.atomic
def change_section(
    *,
    enrollment: StudentEnrollment,
    section: Section,
    roll_number: str | None = None,
    capacity_override_reason: str | None = None,
    actor_has_capacity_override: bool = False,
    actor_id: uuid.UUID,
) -> StudentEnrollment:
    """Mid-session reallocation to a different section of the same class."""
    assert_session_writable(enrollment.academic_session)
    assert_section_belongs_to_class(section=section, school_class=enrollment.school_class)
    _assert_capacity(
        section=section,
        exclude_enrollment_id=enrollment.pk,
        capacity_override_reason=capacity_override_reason,
        actor_has_capacity_override=actor_has_capacity_override,
    )

    enrollment.section = section
    # Roll numbers are unique per section; carry the existing value forward
    # when the caller does not supply a new one rather than clearing it —
    # a genuine collision surfaces as the usual IntegrityError-mapped 409.
    if roll_number is not None:
        enrollment.roll_number = roll_number
    enrollment.updated_by = actor_id
    enrollment.save(update_fields=["section", "roll_number", "updated_by", "updated_at"])
    return enrollment


#: `error.meta.reason` of a withdrawal that `waive_clearance` could let through.
CLEARANCE_BLOCKED = "clearance_blocked"


def clearance_blockers(student: Student) -> list[str]:
    """What the student must settle before leaving (module doc §7.2), one phrase each.

    Each owning module registers its own check in `exit_hooks`. The library reports unreturned
    books; fee dues, transport and asset assignments have no check yet.
    """
    return exit_hooks.registered_blockers(student)


def lock_student_for_delete(student: Student) -> None:
    """Lock the student and refuse with a 409 while another module still has a claim on them.

    `clearance_blockers` can be waived for a withdrawal, never for a delete.
    """
    lock_loaded_student(student)
    blockers = exit_hooks.registered_blockers(student)
    if blockers:
        raise Conflict(f"Cannot delete this student: {'; '.join(blockers)}.")


@transaction.atomic
def withdraw_student(
    *,
    student: Student,
    reason: str,
    effective_date: date,
    waive_clearance: bool = False,
    actor_has_withdrawal_approval: bool = False,
    actor_id: uuid.UUID,
) -> Student:
    """Withdraw a student (module doc §7.2). A single audited action, not a

    separate initiate/approve workflow — no `student_withdrawals` entity
    exists in any entity doc and §16 exposes exactly one endpoint (plan
    deviation A). Blocked while `clearance_blockers()` is non-empty unless the
    caller both passes `waive_clearance` and holds
    `students.withdrawal.approve`.
    """
    lock_loaded_student(student)
    assert_student_active(student)
    blockers = clearance_blockers(student)
    if blockers:
        if not waive_clearance:
            raise DomainRuleViolation(
                {"non_field": f"Cannot withdraw: {'; '.join(blockers)}."},
                meta={"reason": CLEARANCE_BLOCKED},
            )
        if not actor_has_withdrawal_approval:
            raise DomainRuleViolation(
                {
                    "waive_clearance": (
                        "Only a user holding students.withdrawal.approve may waive "
                        "clearance blockers."
                    )
                }
            )

    enrollment = active_enrollment(student)
    if enrollment is not None:
        enrollment.status = EnrollmentStatus.WITHDRAWN
        enrollment.end_date = effective_date
        enrollment.updated_by = actor_id
        enrollment.save(update_fields=["status", "end_date", "updated_by", "updated_at"])

    student.status = StudentStatus.WITHDRAWN
    student.updated_by = actor_id
    student.save(update_fields=["status", "updated_by", "updated_at"])
    exit_hooks.run_exit_handlers(student_id=student.pk, actor_id=actor_id)
    sync_student_portal_accounts(student_id=student.pk, actor_id=actor_id)
    return student


def assert_transfer_campus_fields(
    *,
    transfer_type: str,
    from_campus,
    to_campus,
    external_school_name: str | None,
) -> None:
    """Per-type nullability, service-enforced rather than a check constraint

    (plan deviation E) — a 422 naming the field beats an opaque IntegrityError.
    """
    if transfer_type == TransferType.INTER_CAMPUS:
        if from_campus is None or to_campus is None:
            raise DomainRuleViolation(
                {
                    "non_field": (
                        "Inter-campus transfers require both from_campus_id and to_campus_id."
                    )
                }
            )
        if external_school_name:
            raise DomainRuleViolation(
                {"external_school_name": "Not applicable to an inter-campus transfer."}
            )
    elif transfer_type == TransferType.OUTGOING:
        if from_campus is None:
            raise DomainRuleViolation({"from_campus_id": "Required for an outgoing transfer."})
        if to_campus is not None:
            raise DomainRuleViolation({"to_campus_id": "Not applicable to an outgoing transfer."})
        if not external_school_name:
            raise DomainRuleViolation(
                {"external_school_name": "Required for an outgoing transfer."}
            )
    elif transfer_type == TransferType.INCOMING:
        if to_campus is None:
            raise DomainRuleViolation({"to_campus_id": "Required for an incoming transfer."})
        if from_campus is not None:
            raise DomainRuleViolation({"from_campus_id": "Not applicable to an incoming transfer."})
        if not external_school_name:
            raise DomainRuleViolation(
                {"external_school_name": "Required for an incoming transfer."}
            )


@transaction.atomic
def request_transfer(
    *,
    student: Student,
    transfer_type: str,
    reason: str,
    effective_date: date,
    from_campus=None,
    to_campus=None,
    external_school_name: str | None = None,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> StudentTransfer:
    assert_student_active(student)
    assert_transfer_campus_fields(
        transfer_type=transfer_type,
        from_campus=from_campus,
        to_campus=to_campus,
        external_school_name=external_school_name,
    )
    return StudentTransfer.objects.create(
        tenant_id=tenant_id,
        student=student,
        transfer_type=transfer_type,
        from_campus=from_campus,
        to_campus=to_campus,
        external_school_name=external_school_name,
        reason=reason,
        effective_date=effective_date,
        created_by=actor_id,
        updated_by=actor_id,
    )


def assert_transfer_decidable(*, transfer: StudentTransfer, actor_id: uuid.UUID) -> None:
    if transfer.status != TransferStatus.REQUESTED:
        raise Conflict(f"Transfer is already {transfer.status}.")
    if transfer.created_by == actor_id:
        raise DomainRuleViolation(
            {"non_field": "The initiator of a transfer may not also approve or reject it."}
        )


@transaction.atomic
def approve_transfer(*, transfer: StudentTransfer, actor_id: uuid.UUID) -> StudentTransfer:
    assert_transfer_decidable(transfer=transfer, actor_id=actor_id)
    assert_student_active(transfer.student)
    transfer.status = TransferStatus.APPROVED
    transfer.decided_by = actor_id
    transfer.decided_at = timezone.now()
    transfer.updated_by = actor_id
    transfer.save(update_fields=["status", "decided_by", "decided_at", "updated_by", "updated_at"])
    return transfer


@transaction.atomic
def reject_transfer(*, transfer: StudentTransfer, actor_id: uuid.UUID) -> StudentTransfer:
    assert_transfer_decidable(transfer=transfer, actor_id=actor_id)
    transfer.status = TransferStatus.REJECTED
    transfer.decided_by = actor_id
    transfer.decided_at = timezone.now()
    transfer.updated_by = actor_id
    transfer.save(update_fields=["status", "decided_by", "decided_at", "updated_by", "updated_at"])
    return transfer


@transaction.atomic
def complete_transfer(
    *,
    transfer: StudentTransfer,
    actor_id: uuid.UUID,
    section: Section | None = None,
) -> StudentTransfer:
    """Execute an approved transfer (module doc §6-§7.2).

    Inter-campus: reallocates the student's current enrollment to `section`
    (which must belong to `to_campus`) and moves `student.campus`. Outgoing:
    ends the active enrollment and sets the student's status to
    `transferred`. Incoming has no defined workflow yet (plan drift #2) — this
    is a status-only no-op for that type, documented rather than silently
    guessed at.
    """
    student = transfer.student
    lock_loaded_student(student)
    # Read under the lock, so the second of two completions sees the first.
    transfer.refresh_from_db(fields=["status"])
    if transfer.status != TransferStatus.APPROVED:
        raise Conflict(
            f"Transfer must be approved before it can be completed (currently {transfer.status})."
        )

    # Re-check now, not just at request/approve time: the student's status can have
    # changed in the (possibly long) gap between approval and completion — e.g.
    # withdrawn via a separate action — and completing here would otherwise silently
    # reset that status back to `transferred`, undoing the withdrawal.
    assert_student_active(student)
    if transfer.transfer_type == TransferType.INTER_CAMPUS:
        # assert_transfer_campus_fields guarantees to_campus is set for every
        # inter-campus transfer at creation time; this is the type checker's
        # window into that runtime invariant.
        assert transfer.to_campus is not None
        enrollment = active_enrollment(student)
        # A destination section is only required when there's an active enrollment to
        # reassign — requiring it unconditionally (the original, buggy ordering) made the
        # no-active-enrollment path, which the dashboard's own dialog omits section_id
        # for, always 422 even though there's nothing here for a section to apply to.
        if enrollment is not None:
            if section is None:
                raise DomainRuleViolation(
                    {
                        "section_id": (
                            "A destination section is required to complete an "
                            "inter-campus transfer."
                        )
                    }
                )
            if section.campus_id != transfer.to_campus_id:
                raise DomainRuleViolation(
                    {"section_id": "Section does not belong to the destination campus."}
                )
            assert_section_belongs_to_class(section=section, school_class=enrollment.school_class)
            _assert_capacity(
                section=section,
                exclude_enrollment_id=enrollment.pk,
                capacity_override_reason=None,
                actor_has_capacity_override=False,
            )
            enrollment.section = section
            enrollment.updated_by = actor_id
            enrollment.save(update_fields=["section", "updated_by", "updated_at"])
        student.campus = transfer.to_campus
        student.updated_by = actor_id
        student.save(update_fields=["campus", "updated_by", "updated_at"])
    elif transfer.transfer_type == TransferType.OUTGOING:
        enrollment = active_enrollment(student)
        if enrollment is not None:
            enrollment.status = EnrollmentStatus.TRANSFERRED_OUT
            enrollment.end_date = transfer.effective_date
            enrollment.updated_by = actor_id
            enrollment.save(update_fields=["status", "end_date", "updated_by", "updated_at"])
        student.status = StudentStatus.TRANSFERRED
        student.updated_by = actor_id
        student.save(update_fields=["status", "updated_by", "updated_at"])
        # No clearance check: a student may transfer out with books or dues outstanding.
        exit_hooks.run_exit_handlers(student_id=student.pk, actor_id=actor_id)
        sync_student_portal_accounts(student_id=student.pk, actor_id=actor_id)
    # incoming: no automated side effect — see the docstring.

    transfer.status = TransferStatus.COMPLETED
    transfer.updated_by = actor_id
    transfer.save(update_fields=["status", "updated_by", "updated_at"])
    return transfer


def attach_transfer_certificate(
    *, student_id: uuid.UUID, document_id: uuid.UUID, actor_id: uuid.UUID
) -> bool:
    """Link the transfer certificate issued to a student to the transfer that took them away.

    A replacement certificate replaces the link. False when the student did not leave by a
    transfer recorded here: withdrawn, graduated, or readmitted since.
    """
    transfer = (
        StudentTransfer.objects.alive()
        .select_for_update(of=("self",))
        .filter(
            student_id=student_id,
            student__status=StudentStatus.TRANSFERRED,
            transfer_type=TransferType.OUTGOING,
            status=TransferStatus.COMPLETED,
        )
        .order_by("-effective_date", "-created_at")
        .first()
    )
    if transfer is None:
        return False
    transfer.certificate_document_id = document_id
    transfer.updated_by = actor_id
    transfer.save(update_fields=["certificate_document_id", "updated_by", "updated_at"])
    return True


def close_graduated_portal_accounts(*, student_id: uuid.UUID, actor_id: uuid.UUID) -> None:
    """For academics' promotion execute: a graduated student's enrollment has just closed.

    Graduation leaves `Student.status` as it is, so nothing else tells other modules the student
    left: the exit handlers run here, with no clearance check. The closed enrollment is what ends
    portal eligibility; this deactivates the student's account and any guardian's whose only
    enrolled child this was (ADR-0013: academics calls this module's services).
    """
    exit_hooks.run_exit_handlers(student_id=student_id, actor_id=actor_id)
    sync_student_portal_accounts(student_id=student_id, actor_id=actor_id)


def build_history(student: Student) -> list[dict]:
    """Assemble the student's timeline from enrollments and transfers (module

    doc §10). Promotions and a curated slice of the audit log are the other
    two sources §10 names — promotions have no producer yet (academics is a
    later tier) and folding in raw audit_log entries needs a curation pass to
    avoid noise, so both are left out here rather than half-built.
    """
    events: list[dict] = []

    enrollments = (
        StudentEnrollment.objects.alive()
        .filter(student=student)
        .select_related("academic_session", "school_class", "section")
    )
    for enrollment in enrollments:
        events.append(
            {
                "type": "enrollment",
                "id": str(enrollment.pk),
                "date": enrollment.enrollment_date.isoformat(),
                "status": enrollment.status,
                "academic_session_id": str(enrollment.academic_session_id),
                "academic_session_name": enrollment.academic_session.name,
                "class_id": str(enrollment.school_class_id),
                "class_name": enrollment.school_class.name,
                "section_id": str(enrollment.section_id),
                "section_name": enrollment.section.name,
                "roll_number": enrollment.roll_number,
            }
        )

    transfers = (
        StudentTransfer.objects.alive()
        .filter(student=student)
        .select_related("from_campus", "to_campus")
    )
    for transfer in transfers:
        events.append(
            {
                "type": "transfer",
                "id": str(transfer.pk),
                "date": transfer.effective_date.isoformat(),
                "status": transfer.status,
                "transfer_type": transfer.transfer_type,
                "from_campus_id": str(transfer.from_campus_id) if transfer.from_campus_id else None,
                "from_campus_name": transfer.from_campus.name if transfer.from_campus else None,
                "to_campus_id": str(transfer.to_campus_id) if transfer.to_campus_id else None,
                "to_campus_name": transfer.to_campus.name if transfer.to_campus else None,
                "external_school_name": transfer.external_school_name,
                "reason": transfer.reason,
            }
        )

    events.sort(key=lambda event: event["date"])
    return events


# Column mapping for arbitrary legacy headers is not built (plan §19 gap) —
# the template's exact header names are required. Optional columns may be
# blank; REQUIRED_IMPORT_COLUMNS must all have a value.
IMPORT_COLUMNS = (
    "first_name",
    "last_name",
    "date_of_birth",
    "gender",
    "campus_code",
    "admission_date",
    "preferred_name",
    "blood_group",
    "nationality",
    "religion",
    "previous_school",
)
REQUIRED_IMPORT_COLUMNS = (
    "first_name",
    "last_name",
    "date_of_birth",
    "gender",
    "campus_code",
    "admission_date",
)

# The free-text Student columns an import row can overflow; checked against the model's
# max_length so one long value fails its own row, not the whole job.
_LENGTH_CHECKED_COLUMNS = (
    "first_name",
    "last_name",
    "preferred_name",
    "blood_group",
    "nationality",
    "religion",
    "previous_school",
)


def import_student_row(
    *,
    row: dict[str, str],
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    campuses_by_code: Mapping[str, Campus],
) -> dict[str, str] | None:
    """Create one student from a parsed import row.

    Returns ``None`` on success, or ``{"row", "field", "issue"}`` on failure.
    Each row commits (or rolls back) independently — one bad row must not
    abort the whole batch (module doc §8's migration journey: "reviews the
    row-level error report ... re-imports failed rows only"). The row number
    comes from ``ROW_NUMBER_KEY`` (set by core.imports.tabular), never the row's
    position, so it matches the user's file.

    ``campuses_by_code`` is resolved once per file by the task, so a row costs no
    campus query; a code missing from it is reported as unknown.
    """
    import datetime

    row_number = row[ROW_NUMBER_KEY]

    def error(field: str, issue: str) -> dict[str, str]:
        return {"row": row_number, "field": field, "issue": issue}

    missing = [column for column in REQUIRED_IMPORT_COLUMNS if not row.get(column)]
    if missing:
        return error(missing[0], f"Missing required value for '{missing[0]}'.")

    # The column has no DB choice constraint, so an unchecked value would be stored as-is.
    gender = row["gender"].strip().lower()
    if gender not in Gender.values:
        return error("gender", f"Must be one of: {', '.join(Gender.values)}.")

    dates: dict[str, datetime.date] = {}
    for column in ("date_of_birth", "admission_date"):
        try:
            dates[column] = datetime.date.fromisoformat(row[column].strip())
        except ValueError:
            return error(column, "Must be a date in YYYY-MM-DD format.")

    for column in _LENGTH_CHECKED_COLUMNS:
        model_field = Student._meta.get_field(column)
        # get_field()'s return type also covers reverse relations, which have no max_length.
        limit = model_field.max_length if isinstance(model_field, Field) else None
        if limit is not None and len(row.get(column) or "") > limit:
            return error(column, f"Must be at most {limit} characters.")

    campus = campuses_by_code.get(row["campus_code"])
    if campus is None:
        return error("campus_code", f"No campus with code '{row['campus_code']}'.")

    # One transaction (with the tenant GUC re-applied for it — see
    # core.tenancy.context.tenant_atomic) for the whole row, not just the create:
    # this is what actually makes each row "commit independently" as the docstring
    # above promises, rather than nesting as a savepoint inside whatever
    # transaction the caller happens to already have open.
    try:
        with tenant_atomic(tenant_id):
            create_student(
                campus=campus,
                admission_date=dates["admission_date"],
                date_of_birth=dates["date_of_birth"],
                first_name=row["first_name"],
                last_name=row["last_name"],
                gender=gender,
                preferred_name=row.get("preferred_name") or None,
                blood_group=row.get("blood_group") or None,
                nationality=row.get("nationality") or None,
                religion=row.get("religion") or None,
                previous_school=row.get("previous_school") or None,
                actor_id=actor_id,
                tenant_id=tenant_id,
            )
    except DomainRuleViolation as exc:
        detail = exc.detail
        if isinstance(detail, dict) and detail:
            field, issue = next(iter(detail.items()))
            return error(str(field), str(issue))
        return error("non_field", str(detail))
    except QuotaExceeded as exc:
        # Another create used the place since the upload's check: this row is refused.
        return error("non_field", str(exc.detail))
    except IntegrityError:
        return error("non_field", "This row conflicts with existing data.")
    except DataError:
        # Backstop for a column the length check above doesn't cover.
        return error("non_field", "A value in this row doesn't fit its column.")
    return None


def build_student_export_csv(*, tenant_id: uuid.UUID) -> bytes:
    """All of a tenant's students as CSV (module doc §16, students.student.export).

    Not record-scope-narrowed: export is admin-only (STUDENT_IO —
    school_admin/it_admin), a role whose grant is already `all` in practice,
    so a per-caller scope filter would add complexity without a real caller
    it protects against today.
    """
    import csv
    import io

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "admission_number",
            "first_name",
            "last_name",
            "date_of_birth",
            "gender",
            "campus_code",
            "status",
            "admission_date",
        ]
    )
    # `.iterator()`, not `list(...)`: mirrors build_staff_export_csv's identical fix
    # — a full-tenant export must not hold every Student row (and its related
    # Campus) in memory as Python objects at once (chunk_size defaults to 2000).
    # The whole call, not just "later chunks", has to run inside `tenant_atomic`:
    # `.iterator()` runs no query until the first row is consumed, and by then the
    # RLS policy needs `app.tenant_id` set — and in prod, PgBouncer's
    # transaction-pooling mode (`server_reset_query_always`) tears down a
    # server-side cursor the instant its opening transaction ends, so the cursor
    # itself would not survive past the `with` block either way.
    # Known trade-off: this pins one pooled DB connection for the whole export —
    # see docs/deferred-work.md ("exports hold a pooled DB connection").
    with tenant_atomic(tenant_id):
        students = (
            Student.objects.alive()
            .select_related("campus")
            .order_by("last_name", "first_name")
            .iterator()
        )
        for student in students:
            # Every cell: names are user-typed, and Excel runs a cell that starts
            # with `=` as a formula.
            writer.writerow(
                spreadsheet_safe_row(
                    (
                        student.admission_number,
                        student.first_name,
                        student.last_name,
                        student.date_of_birth.isoformat(),
                        student.gender,
                        student.campus.code,
                        student.status,
                        student.admission_date.isoformat(),
                    )
                )
            )
    return buffer.getvalue().encode("utf-8")


def render_id_cards_pdf(*, student_ids: list[uuid.UUID], tenant_id: uuid.UUID) -> tuple[bytes, int]:
    """Render one merged PDF, one page per student (module doc §6, §17).

    QR only, no barcode: api-architecture.md names "QR/barcode generation" as
    in-process with no external dependency, but does not mandate both appear
    on the card — a documented scope trim, not an oversight. The QR payload
    is a plain "{tenant_id}:{admission_number}" string; there is no
    verification endpoint yet to resolve it against (a later-tier concern).

    Returns ``(pdf_bytes, rendered_count)`` — a caller-supplied id that does not
    resolve to a live student (already withdrawn, wrong tenant, typo'd) is
    silently skipped rather than failing the whole batch, so the caller needs
    the actual rendered count to report, not just ``len(student_ids)``.
    """
    import base64
    import io

    import qrcode

    from core.documents import html as document_html
    from core.documents import render_pdf

    with tenant_atomic(tenant_id):
        students = list(Student.objects.alive().filter(pk__in=student_ids).select_related("campus"))

    cards_html = []
    for student in students:
        qr_image = qrcode.make(f"{tenant_id}:{student.admission_number}")
        buffer = io.BytesIO()
        qr_image.save(buffer, format="PNG")
        qr_data_uri = "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()
        # **Every interpolated value escaped.** These are names a registrar
        # typed, and a pupil recorded as `O'Brien & Sons` or with a surname
        # containing a tag rewrote the card rather than appearing on it. The QR
        # data URI goes through `attr` because it sits inside a quoted attribute.
        full_name = document_html.text(f"{student.first_name} {student.last_name}")
        cards_html.append(
            f"""
            <div class="card">
              <h2>{full_name}</h2>
              <p class="admission-number">{document_html.text(student.admission_number)}</p>
              <p>{document_html.text(student.campus.name)}</p>
              <img src="{document_html.attr(qr_data_uri)}" width="80" height="80" alt="" />
            </div>
            """
        )

    html = f"""
    <html>
      <head>
        <style>
          @page {{ size: A4; margin: 12mm; }}
          .card {{
            page-break-after: always;
            padding: 24px;
            font-family: sans-serif;
          }}
          .admission-number {{
            font-variant-numeric: tabular-nums;
          }}
        </style>
      </head>
      <body>{"".join(cards_html)}</body>
    </html>
    """
    return render_pdf(html), len(students)
