"""The school's data a file is checked against, read once per file."""

from __future__ import annotations

import datetime
import uuid
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field

from django.db.models import Count, Exists, Max, OuterRef, Q

from apps.school_organization.models import AcademicSession, Campus, Class, Section
from apps.school_organization.services import assert_session_writable, section_seats_remaining
from apps.student_management.guardians.services import GUARDIAN_SCOPE
from apps.student_management.models import (
    EnrollmentStatus,
    Guardian,
    Student,
    StudentEnrollment,
)
from apps.student_management.student_imports.columns import IMPORT_PERMISSION
from apps.student_management.student_imports.guardian_matching import (
    GuardianDirectory,
    PlannedGuardian,
)
from apps.student_management.student_imports.text import id_key, name_key, phone_key
from core.rbac.models import User
from core.rbac.permissions import scope_queryset

type Identity = tuple[str, datetime.date]
type GuardianVersion = tuple[int, datetime.datetime | None]

_EVERYONE = Q()


@dataclass(frozen=True)
class KnownStudent:
    identity: Identity
    campus_id: uuid.UUID
    is_in_a_class: bool


class StudentIndex:
    """Current students, by admission number and by name and birth date."""

    def __init__(self, matching: Q = _EVERYONE) -> None:
        self.by_number: dict[str, KnownStudent] = {}
        self.by_identity: dict[Identity, KnownStudent] = {}
        in_a_class = StudentEnrollment.objects.alive().filter(
            student=OuterRef("pk"), status=EnrollmentStatus.ACTIVE
        )
        rows = (
            Student.objects.alive()
            .filter(matching)
            .annotate(is_in_a_class=Exists(in_a_class))
            .values_list(
                "admission_number",
                "first_name",
                "last_name",
                "date_of_birth",
                "campus_id",
                "is_in_a_class",
            )
        )
        for number, first_name, last_name, born, campus_id, is_in_a_class in rows:
            student = KnownStudent(
                identity=(name_key(first_name, last_name), born),
                campus_id=campus_id,
                is_in_a_class=is_in_a_class,
            )
            self.by_number[number.upper()] = student
            self.by_identity.setdefault(student.identity, student)


@dataclass
class SectionSeats:
    section: Section
    occupied: int
    roll_numbers: set[str] = field(default_factory=set)

    @property
    def is_full(self) -> bool:
        remaining = section_seats_remaining(self.section, occupied=self.occupied)
        return remaining is not None and remaining < 1


@dataclass(frozen=True)
class Lookups:
    session: AcademicSession
    #: Reachable campuses by code; classes by code and by name; the keys are folded.
    campuses: dict[str, list[Campus]]
    classes: dict[str, list[Class]]
    sections: dict[tuple[uuid.UUID, uuid.UUID, str], list[SectionSeats]]
    students: StudentIndex
    guardians: GuardianDirectory
    guardian_version: GuardianVersion
    reachable_campus_ids: frozenset[uuid.UUID]


def reachable_campuses(user: User) -> list[Campus]:
    """The active campuses the user may import to."""
    campuses = Campus.objects.alive().filter(is_active=True).order_by("code")
    return list(scope_queryset(campuses, user, permission=IMPORT_PERMISSION, campus_field="id"))


def active_sections(campuses: Iterable[Campus]) -> list[Section]:
    return list(
        Section.objects.alive()
        .filter(
            campus__in=[campus.pk for campus in campuses],
            is_active=True,
            school_class__is_active=True,
            school_class__deleted_at__isnull=True,
        )
        .select_related("school_class", "campus")
        .order_by("school_class__level", "campus__code", "name")
    )


def active_classes() -> list[Class]:
    return list(Class.objects.alive().filter(is_active=True).order_by("level"))


def read_guardian_version() -> GuardianVersion:
    """Changes whenever a guardian of the school is added, edited or deleted."""
    found = Guardian.objects.alive().aggregate(count=Count("pk"), latest=Max("updated_at"))
    return found["count"], found["latest"]


def load_guardians(user: User) -> GuardianDirectory:
    """A guardian the importer cannot reach is left out, so the file treats them as unknown."""
    reachable = scope_queryset(
        Guardian.objects.alive(), user, permission=IMPORT_PERMISSION, **GUARDIAN_SCOPE
    ).order_by("created_at", "pk")
    # By id: a campus scope joins the guardian's students, so one guardian may come back twice.
    found = {
        pk: PlannedGuardian(
            name=name_key(first_name, last_name),
            phone=phone_key(phone),
            national_id=id_key(national_id or ""),
            guardian_id=pk,
        )
        for pk, first_name, last_name, phone, national_id in reachable.values_list(
            "pk", "first_name", "last_name", "phone", "national_id"
        )
    }
    return GuardianDirectory(found.values())


def load_lookups(*, actor_id: uuid.UUID, session_id: uuid.UUID) -> Lookups:
    """Runs with the school bound. Refuses a session that is closed for changes."""
    user = User.objects.get(pk=actor_id)
    session = AcademicSession.objects.alive().get(pk=session_id)
    assert_session_writable(session)
    campuses = reachable_campuses(user)
    by_code: dict[str, list[Campus]] = defaultdict(list)
    for campus in campuses:
        by_code[name_key(campus.code)].append(campus)
    classes: dict[str, list[Class]] = defaultdict(list)
    for school_class in active_classes():
        for key in {name_key(school_class.name), name_key(school_class.code or "")} - {""}:
            classes[key].append(school_class)
    # Before the guardians, so a change between the two reads is noticed later.
    guardian_version = read_guardian_version()
    return Lookups(
        session=session,
        campuses=dict(by_code),
        classes=dict(classes),
        sections=_sections(campuses),
        students=StudentIndex(),
        guardians=load_guardians(user),
        guardian_version=guardian_version,
        reachable_campus_ids=frozenset(campus.pk for campus in campuses),
    )


def _sections(
    campuses: Iterable[Campus],
) -> dict[tuple[uuid.UUID, uuid.UUID, str], list[SectionSeats]]:
    sections = active_sections(campuses)
    enrollments = StudentEnrollment.objects.alive().filter(
        section__in=[section.pk for section in sections]
    )
    # Counted across sessions, as the enrolment's own capacity check does.
    occupied = {
        row["section_id"]: row["students"]
        for row in enrollments.filter(status=EnrollmentStatus.ACTIVE)
        .order_by()
        .values("section_id")
        .annotate(students=Count("pk"))
    }
    seats = {
        section.pk: SectionSeats(section, occupied=occupied.get(section.pk, 0))
        for section in sections
    }
    # An ended enrolment still holds its roll number: the unique constraint counts it.
    taken = enrollments.filter(roll_number__isnull=False).values_list("section_id", "roll_number")
    for section_id, roll_number in taken:
        seats[section_id].roll_numbers.add(roll_number)
    found: dict[tuple[uuid.UUID, uuid.UUID, str], list[SectionSeats]] = defaultdict(list)
    for section in sections:
        key = (section.campus_id, section.school_class_id, name_key(section.name))
        found[key].append(seats[section.pk])
    return dict(found)
