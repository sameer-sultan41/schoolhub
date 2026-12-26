"""Carrying out an import's plan: one transaction per row, through the existing services.

The plan may be minutes old by the time a row is saved, so each row checks again, under locks,
whatever somebody else could have changed. Locks are taken in one order: school, session, the
student's name and birth date, plan limit, number counter, section.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Mapping
from collections.abc import Set as AbstractSet
from dataclasses import replace
from typing import Any, NamedTuple

from django.db import DataError, IntegrityError
from django.db.models import Model, Q
from rest_framework.serializers import ModelSerializer

from apps.school_organization.models import AcademicSession, Campus, Section
from apps.school_organization.services import LOCKED_SESSION_STATES
from apps.student_management.guardians.services import GUARDIAN_SCOPE, create_guardian
from apps.student_management.models import EmergencyContact, Guardian, Student
from apps.student_management.serializers import (
    EmergencyContactSerializer,
    GuardianSerializer,
    StudentEnrollmentSerializer,
    StudentGuardianSerializer,
    StudentSerializer,
)
from apps.student_management.services import (
    add_emergency_contact,
    create_student,
    enroll_student,
    link_guardian,
)
from apps.student_management.student_imports.columns import IMPORT_PERMISSION
from apps.student_management.student_imports.guardian_matching import (
    GuardianDirectory,
    PlannedGuardian,
    UnclearGuardian,
)
from apps.student_management.student_imports.lookups import (
    Lookups,
    StudentIndex,
    load_guardians,
    reachable_campuses,
    read_guardian_version,
)
from apps.student_management.student_imports.plan import (
    HERE_ELSEWHERE,
    NUMBER_TAKEN,
    ROLL_NUMBER_TAKEN,
    SECTION_FULL,
    UNKNOWN_CAMPUS,
    UNKNOWN_SECTION,
    FilePlan,
    RowPlan,
    identity_refusal,
    saved_student,
    skipped_row,
)
from apps.student_management.student_imports.report import build_report
from apps.student_management.student_imports.rows import GuardianValues, Issue
from apps.student_management.student_imports.text import id_key, name_key, phone_key
from core.api.exceptions import DomainRuleViolation
from core.audit.services import record_system_audit
from core.rbac.models import User
from core.rbac.permissions import scope_queryset
from core.tenancy.context import tenant_atomic
from core.tenancy.models import Tenant
from core.tenancy.quotas import QuotaExceeded

WHOLE_ROW = "non_field"
SESSION_CLOSED = "The academic year was closed while the file was being imported."
LIMIT_REACHED = "The school reached its plan's limit of students."
CONFLICT = "This row conflicts with something saved at the same time. Import the file again."
CANNOT_SAVE = "A value in this row could not be saved."
DATES_CHANGED = "The academic year's dates changed during the import. Import the file again."
NUMBERING_BROKEN = "The school's admission number pattern has a mistake. Correct it in settings."

_ROLL_NUMBER_CONSTRAINT = "student_enrollments_unique_roll_per_section"


class RowOutcome(NamedTuple):
    """Both None when the row was saved."""

    error: Issue | None = None
    skipped: Issue | None = None


class _Refused(Exception):
    """Rolls the row back. The services' own words may name a student, so none are passed on."""

    def __init__(self, column: str, issue: str) -> None:
        super().__init__(issue)
        self.column = column
        self.issue = issue


class RowSaver:
    """Saves one file's rows in order, remembering the guardians it has added."""

    def __init__(
        self,
        *,
        tenant_id: uuid.UUID,
        actor_id: uuid.UUID,
        lookups: Lookups,
        reserved_numbers: AbstractSet[str],
    ) -> None:
        self._owner: dict[str, Any] = {"tenant_id": tenant_id, "actor_id": actor_id}
        self._session_id = lookups.session.pk
        self._reserved_numbers = reserved_numbers
        self._guardian_version = lookups.guardian_version
        #: None while the plan's own matches still hold; reloaded once somebody else changes one.
        self._directory: GuardianDirectory | None = None
        self._matched: list[tuple[PlannedGuardian, Guardian]] = []
        self._added: list[Guardian] = []
        self.created_guardian_ids: set[uuid.UUID] = set()
        self.linked_guardian_ids: set[uuid.UUID] = set()

    def save(self, row: RowPlan) -> RowOutcome:
        self._matched, self._added = [], []
        try:
            with tenant_atomic(self._owner["tenant_id"]):
                skipped = self._save(row)
        except _Refused as refusal:
            return self._refused(row, refusal.column, refusal.issue)
        except QuotaExceeded:
            return self._refused(row, WHOLE_ROW, LIMIT_REACHED)
        except IntegrityError as conflict:
            if _ROLL_NUMBER_CONSTRAINT in str(conflict):
                return self._refused(row, "roll_number", ROLL_NUMBER_TAKEN)
            return self._refused(row, WHOLE_ROW, CONFLICT)
        except DataError:
            return self._refused(row, WHOLE_ROW, CANNOT_SAVE)
        if skipped is None:
            self._remember_guardians()
        return RowOutcome(skipped=skipped)

    @staticmethod
    def _refused(row: RowPlan, column: str, issue: str) -> RowOutcome:
        return RowOutcome(error=Issue(row.values.row, column, issue))

    def _save(self, row: RowPlan) -> Issue | None:
        # One row at a time per school, so a second import finds what this one adds.
        Tenant.objects.select_for_update(no_key=True).get(pk=self._owner["tenant_id"])
        session = self._open_session()
        importer, campuses = self._importer(row)

        values = row.values
        students = StudentIndex(
            Q(date_of_birth=values.student["date_of_birth"])
            | Q(admission_number__iexact=values.student.get("admission_number", ""))
        )
        reachable = {campus.pk for campus in campuses}
        known = saved_student(values, students, reachable_campus_ids=reachable)
        if known is not None:
            return skipped_row(values, known, reachable_campus_ids=reachable)
        if refusal := identity_refusal(values, students):
            raise _Refused(*refusal)

        guardians = self._guardians(row, importer)
        student = self._create_student(row)
        for index, (link, guardian) in enumerate(zip(row.guardians, guardians, strict=True)):
            linked = link_guardian(
                student=student,
                guardian=guardian,
                relationship=link.relationship,
                is_primary=index == 0,
                is_fee_responsible=index == 0,
                **self._owner,
            )
            self._audit(linked, StudentGuardianSerializer)
        self._audit(self._add_contact(row, student, guardians[0]), EmergencyContactSerializer)
        self._enroll(row, student, session)
        return None

    def _open_session(self) -> AcademicSession:
        session = (
            AcademicSession.objects.alive()
            .select_for_update(no_key=True)
            .filter(pk=self._session_id)
            .first()
        )
        if session is None or session.status in LOCKED_SESSION_STATES:
            raise _Refused(WHOLE_ROW, SESSION_CLOSED)
        return session

    def _importer(self, row: RowPlan) -> tuple[User, list[Campus]]:
        """Read again for each row, so access taken away during the import ends it."""
        importer = User.objects.filter(pk=self._owner["actor_id"], is_active=True).first()
        campuses = reachable_campuses(importer) if importer else []
        if importer is None or row.campus not in campuses:
            raise _Refused("campus_code", UNKNOWN_CAMPUS)
        return importer, campuses

    def _create_student(self, row: RowPlan) -> Student:
        reason = row.values.same_name_reason
        try:
            student = create_student(
                **row.values.student,
                campus=row.campus,
                duplicate_override_reason=reason,
                reserved_numbers=self._reserved_numbers,
                **self._owner,
            )
        except DomainRuleViolation as refusal:
            if _is_about(refusal, "admission_number"):
                raise _Refused("admission_number", NUMBER_TAKEN) from refusal
            if _is_about(refusal, WHOLE_ROW):
                raise _Refused("first_name", HERE_ELSEWHERE) from refusal
            raise _Refused("admission_number", NUMBERING_BROKEN) from refusal
        extra = {"duplicate_override_reason": reason} if reason else {}
        self._audit(student, StudentSerializer, **extra)
        return student

    def _add_contact(
        self, row: RowPlan, student: Student, first_guardian: Guardian
    ) -> EmergencyContact:
        contact: Mapping[str, Any] = row.values.emergency_contact or {
            "name": f"{first_guardian.first_name} {first_guardian.last_name}",
            "relationship": row.guardians[0].relationship,
            "phone": first_guardian.phone,
        }
        return add_emergency_contact(student=student, **contact, **self._owner)

    def _enroll(self, row: RowPlan, student: Student, session: AcademicSession) -> None:
        try:
            enrollment = enroll_student(
                student=student,
                academic_session=session,
                school_class=row.school_class,
                section=row.section,
                enrollment_date=row.enrollment_date,
                roll_number=row.values.roll_number,
                **self._owner,
            )
        except DomainRuleViolation as refusal:
            # The session is locked, but its dates may have changed since the plan.
            if _is_about(refusal, "enrollment_date"):
                raise _Refused("admission_date", DATES_CHANGED) from refusal
            # The capacity rule is the only one that names no field.
            if isinstance(refusal.detail, dict):
                raise _Refused(WHOLE_ROW, CONFLICT) from refusal
            raise _Refused("section", SECTION_FULL) from refusal
        # After the service, which locks the section: nobody can switch it off any more.
        is_open = (
            Section.objects.alive()
            .filter(
                pk=row.section.pk,
                campus=row.campus,
                school_class=row.school_class,
                is_active=True,
                school_class__is_active=True,
                school_class__deleted_at__isnull=True,
            )
            .exists()
        )
        if not is_open:
            raise _Refused("section", UNKNOWN_SECTION)
        self._audit(enrollment, StudentEnrollmentSerializer, action="enroll")

    def _guardians(self, row: RowPlan, importer: User) -> list[Guardian]:
        version = read_guardian_version()
        if version != self._guardian_version:
            self._directory = load_guardians(importer)
            self._guardian_version = version
        people = [
            (_with_planned_id(person, link.guardian), link.guardian)
            for person, link in zip(row.values.guardians, row.guardians, strict=True)
        ]
        # Both are looked up before either is added, so a reloaded directory holds only saved ones.
        known = [self._known_guardian(person, planned, importer) for person, planned in people]
        return [
            guardian or self._add_guardian(person, planned)
            for guardian, (person, planned) in zip(known, people, strict=True)
        ]

    def _known_guardian(
        self, person: GuardianValues, planned: PlannedGuardian, importer: User
    ) -> Guardian | None:
        """The planned person if that still holds, otherwise the matching rules decide again."""
        if planned.guardian_id is not None:
            guardian = self._unchanged(planned, importer)
            if guardian is not None:
                self._matched.append((planned, guardian))
                return guardian
        elif self._directory is None:
            return None

        # Twice: a match may be edited after the directory was read, and is never linked unchecked.
        for _ in range(2):
            if self._directory is None:
                self._directory = load_guardians(importer)
            try:
                match = self._directory.resolve(person)
            except UnclearGuardian as unclear:
                raise _Refused(person.prefix + unclear.column, unclear.issue) from unclear
            if match.guardian.guardian_id is None:
                return None
            guardian = self._unchanged(match.guardian, importer)
            if guardian is not None:
                self._matched.append((planned, guardian))
                return guardian
            self._directory = None
        raise _Refused(WHOLE_ROW, CONFLICT)

    def _unchanged(self, planned: PlannedGuardian, importer: User) -> Guardian | None:
        guardian: Guardian | None = scope_queryset(
            Guardian.objects.alive().filter(pk=planned.guardian_id),
            importer,
            permission=IMPORT_PERMISSION,
            **GUARDIAN_SCOPE,
        ).first()
        if guardian is None or _keys(guardian) != (
            planned.name,
            planned.phone,
            planned.national_id,
        ):
            return None
        return guardian

    def _add_guardian(self, person: GuardianValues, planned: PlannedGuardian) -> Guardian:
        guardian = create_guardian(
            first_name=person.first_name,
            last_name=person.last_name,
            phone=person.phone,
            email=person.email,
            occupation=person.occupation,
            national_id=person.national_id or None,
            **self._owner,
        )
        self._audit(guardian, GuardianSerializer)
        self._matched.append((planned, guardian))
        self._added.append(guardian)
        return guardian

    def _remember_guardians(self) -> None:
        """After the commit: a row that was rolled back added nobody."""
        for planned, guardian in self._matched:
            planned.guardian_id = guardian.pk
            self.linked_guardian_ids.add(guardian.pk)
        count, latest = self._guardian_version
        for guardian in self._added:
            self.created_guardian_ids.add(guardian.pk)
            count += 1
            latest = max(latest, guardian.updated_at) if latest else guardian.updated_at
            if self._directory is not None:
                name, phone, national_id = _keys(guardian)
                self._directory.add(
                    PlannedGuardian(
                        name=name, phone=phone, national_id=national_id, guardian_id=guardian.pk
                    )
                )
        self._guardian_version = (count, latest)

    def _audit(
        self,
        instance: Model,
        serializer: type[ModelSerializer],
        *,
        action: str = "create",
        **extra: str,
    ) -> None:
        """The entry the API writes for the same record; the services leave it to their callers."""
        record_system_audit(
            self._owner["tenant_id"],
            action,
            instance,
            context={**serializer(instance).data, **extra},
            actor_id=self._owner["actor_id"],
        )


def _with_planned_id(person: GuardianValues, planned: PlannedGuardian) -> GuardianValues:
    """Another row may be the one that gives this person's ID: match and save them by it."""
    if person.national_id or planned.values is None:
        return person
    return replace(person, national_id=planned.values.national_id)


def _is_about(refusal: DomainRuleViolation, field: str) -> bool:
    return isinstance(refusal.detail, dict) and field in refusal.detail


def _keys(guardian: Guardian) -> tuple[str, str, str]:
    return (
        name_key(guardian.first_name, guardian.last_name),
        phone_key(guardian.phone),
        id_key(guardian.national_id or ""),
    )


def save_file(
    plan: FilePlan, *, saver: RowSaver, on_row: Callable[[int], None] = lambda done: None
) -> dict[str, Any]:
    """Save every ready row; return the job's report."""
    errors, skipped = list(plan.issues), list(plan.skipped)
    succeeded = 0
    already_decided = plan.total - len(plan.ready)
    for done, row in enumerate(plan.ready, start=already_decided + 1):
        outcome = saver.save(row)
        if outcome.error is not None:
            errors.append(outcome.error)
        elif outcome.skipped is not None:
            skipped.append(outcome.skipped)
        else:
            succeeded += 1
        on_row(done)
    created = saver.created_guardian_ids
    return build_report(
        plan,
        check_only=False,
        succeeded=succeeded,
        guardians_created=len(created),
        guardians_linked=len(saver.linked_guardian_ids - created),
        errors=errors,
        skipped=skipped,
    )
