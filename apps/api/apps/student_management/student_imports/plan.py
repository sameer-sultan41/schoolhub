"""What an import would do with each row, worked out without writing anything.

The check-only run reports this plan. A save makes it again and carries it out; the services
decide each rule once more as they write.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Callable, Mapping, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass, field
from typing import Any

from apps.school_organization.models import Campus, Class, Section
from apps.student_management.services import (
    assert_date_in_session,
    assert_section_belongs_to_class,
)
from apps.student_management.student_imports.guardian_matching import (
    PlannedGuardian,
    UnclearGuardian,
)
from apps.student_management.student_imports.lookups import (
    Identity,
    KnownStudent,
    Lookups,
    SectionSeats,
    StudentIndex,
)
from apps.student_management.student_imports.rows import (
    Issue,
    RowReader,
    RowValues,
    unknown_headings,
)
from apps.student_management.student_imports.text import name_key
from core.api.exceptions import DomainRuleViolation

ALREADY_HERE = "This student is already at the school. Nothing was changed."
HERE_WITHOUT_CLASS = (
    "This student is already at the school but is not in a class. Enrol them from their profile."
)
# For a student at a campus the importer cannot reach. The same whatever admission number the row
# has, so guessing numbers does not confirm that child's own.
HERE_ELSEWHERE = (
    "A student with this name and date of birth is already at the school. If they are two people, "
    "give this one an admission number and say why in same_name_reason."
)
NUMBER_TAKEN = "Another student has this admission number."
SAME_NAME_AND_BIRTH = (
    "A student with this name and date of birth is already at the school under another admission "
    "number. If they are two people, say why in same_name_reason."
)
UNKNOWN_CAMPUS = "No campus you can import to has this code."
UNKNOWN_CLASS = "No active class has this name or code."
UNCLEAR_CLASS = "More than one class matches this. Use the class code."
UNKNOWN_SECTION = "This class has no active section with this name at this campus."
UNCLEAR_SECTION = "More than one section of this class matches this name. Rename one of them first."
SECTION_FULL = "This section is full. Raise its capacity or choose another section."
ROLL_NUMBER_TAKEN = "Another student in this section has this roll number."
AFTER_SESSION = "The admission date is after the end of the academic year."
BOTH_GUARDIANS_SAME = "Both guardians are the same person. Clear the guardian2 columns."


@dataclass(frozen=True)
class PlannedLink:
    guardian: PlannedGuardian
    relationship: str


@dataclass(frozen=True)
class RowPlan:
    values: RowValues
    campus: Campus
    school_class: Class
    section: Section
    enrollment_date: datetime.date
    #: The first is the primary guardian and pays the fees.
    guardians: tuple[PlannedLink, ...]


@dataclass
class FilePlan:
    total: int
    ready: list[RowPlan] = field(default_factory=list)
    skipped: list[Issue] = field(default_factory=list)
    issues: list[Issue] = field(default_factory=list)
    notes: list[Issue] = field(default_factory=list)
    #: Upper case. No automatic number may be one of these.
    typed_numbers: set[str] = field(default_factory=set)


@dataclass
class _Placement:
    campus: Campus | None = None
    school_class: Class | None = None
    seats: SectionSeats | None = None


def _identity(student: Mapping[str, Any]) -> Identity | None:
    try:
        name = name_key(student["first_name"], student["last_name"])
        return name, student["date_of_birth"]
    except KeyError:
        return None


def _number(student: Mapping[str, Any]) -> str:
    return student.get("admission_number", "").upper()


def saved_student(
    values: RowValues, students: StudentIndex, *, reachable_campus_ids: AbstractSet[uuid.UUID]
) -> KnownStudent | None:
    """The saved student this row is about, so the row is skipped."""
    identity, number = _identity(values.student), _number(values.student)
    if identity is None:
        return None
    # A reason says this is somebody else.
    namesake = None if values.same_name_reason else students.by_identity.get(identity)
    holder = students.by_number.get(number)
    is_same = holder is not None and holder.identity == identity
    if holder and is_same and (namesake or holder.campus_id in reachable_campus_ids):
        return holder
    if namesake and (not number or namesake.campus_id not in reachable_campus_ids):
        return namesake
    return None


def identity_refusal(values: RowValues, students: StudentIndex) -> tuple[str, str] | None:
    """The column and reason, when the row's number or name belongs to another saved student."""
    if _number(values.student) in students.by_number:
        return "admission_number", NUMBER_TAKEN
    if not values.same_name_reason and _identity(values.student) in students.by_identity:
        return "admission_number", SAME_NAME_AND_BIRTH
    return None


def skipped_row(
    values: RowValues, known: KnownStudent, *, reachable_campus_ids: AbstractSet[uuid.UUID]
) -> Issue:
    reason = HERE_ELSEWHERE
    if known.campus_id in reachable_campus_ids:
        reason = ALREADY_HERE if known.is_in_a_class else HERE_WITHOUT_CLASS
    return Issue(values.row, "first_name", reason)


def count_new_students(rows: Sequence[Mapping[str, str]], *, date_format: str) -> int:
    """How many students the file would add at most, for the plan limit.

    A bad cell, a saved student or a repeat within the file adds none. Classes and guardians are
    not checked here.
    """
    students = StudentIndex()
    reader = RowReader(date_format=date_format)
    numbers: set[str] = set()
    identities: set[Identity | None] = set()
    new = 0
    for row in rows:
        values, issues = reader.read(row)
        number, identity = _number(values.student), _identity(values.student)
        is_repeat = number in numbers or (identity in identities and not values.same_name_reason)
        if issues or is_repeat or identity_refusal(values, students):
            continue
        new += 1
        identities.add(identity)
        if number:
            numbers.add(number)
    return new


def plan_file(
    rows: Sequence[Mapping[str, str]],
    *,
    lookups: Lookups,
    date_format: str,
    on_row: Callable[[int], None] = lambda done: None,
) -> FilePlan:
    planner = _Planner(lookups, total=len(rows))
    planner.plan.notes += unknown_headings(rows)
    reader = RowReader(date_format=date_format)
    for done, row in enumerate(rows, start=1):
        planner.plan_row(*reader.read(row))
        on_row(done)
    return planner.plan


class _Planner:
    def __init__(self, lookups: Lookups, *, total: int) -> None:
        self.plan = FilePlan(total=total)
        self._lookups = lookups
        # What earlier good rows took, with the row that took it.
        self._numbers: dict[str, str] = {}
        self._identities: dict[Identity, str] = {}
        self._roll_numbers: dict[tuple[uuid.UUID, str], str] = {}

    def plan_row(self, values: RowValues, read_issues: list[Issue]) -> None:
        found = {issue.field: issue.issue for issue in read_issues}
        # First: a row imported before may name a section that has since filled up. A number that
        # cannot be read may be somebody else's, so that row is refused instead.
        reachable = self._lookups.reachable_campus_ids
        known = saved_student(values, self._lookups.students, reachable_campus_ids=reachable)
        if known is not None and "admission_number" not in found:
            self.plan.skipped.append(skipped_row(values, known, reachable_campus_ids=reachable))
            return
        if number := _number(values.student):
            self.plan.typed_numbers.add(number)
        notes: dict[str, str] = {}

        self._check_identity(values, found)
        placement = self._place(values, found)
        enrollment_date = self._enrollment_date(values, found)
        guardians = self._match_guardians(values, found, notes)

        if found:
            self.plan.issues += [Issue(values.row, name, issue) for name, issue in found.items()]
            return
        # Nothing was refused, so every required part is here.
        assert placement.campus and placement.school_class and placement.seats and enrollment_date
        self._take(values, placement.seats, guardians)
        self.plan.notes += [Issue(values.row, name, note) for name, note in notes.items()]
        self.plan.ready.append(
            RowPlan(
                values=values,
                campus=placement.campus,
                school_class=placement.school_class,
                section=placement.seats.section,
                enrollment_date=enrollment_date,
                guardians=guardians,
            )
        )

    def _check_identity(self, values: RowValues, found: dict[str, str]) -> None:
        refusal = identity_refusal(values, self._lookups.students)
        if refusal is not None:
            found.setdefault(*refusal)
        number, identity = _number(values.student), _identity(values.student)
        if number in self._numbers:
            found.setdefault(
                "admission_number", f"Row {self._numbers[number]} has the same admission number."
            )
        if identity in self._identities and not values.same_name_reason:
            found.setdefault(
                "first_name",
                f"Row {self._identities[identity]} has the same name and date of birth. If they "
                "are two people, say why in same_name_reason.",
            )

    def _place(self, values: RowValues, found: dict[str, str]) -> _Placement:
        named = values.placement
        placement = _Placement()
        if code := named.get("campus_code"):
            campuses = self._lookups.campuses.get(name_key(code), [])
            if len(campuses) == 1:
                placement.campus = campuses[0]
            else:
                found["campus_code"] = UNKNOWN_CAMPUS
        if text := named.get("class"):
            classes = self._lookups.classes.get(name_key(text), [])
            if len(classes) == 1:
                placement.school_class = classes[0]
            else:
                found["class"] = UNCLEAR_CLASS if classes else UNKNOWN_CLASS
        section = named.get("section")
        if section and placement.campus and placement.school_class:
            key = (placement.campus.pk, placement.school_class.pk, name_key(section))
            sections = self._lookups.sections.get(key, [])
            if len(sections) != 1:
                found["section"] = UNCLEAR_SECTION if sections else UNKNOWN_SECTION
            else:
                placement.seats = sections[0]
                self._check_seat(values, sections[0], placement.school_class, found)
        return placement

    def _check_seat(
        self, values: RowValues, seats: SectionSeats, school_class: Class, found: dict[str, str]
    ) -> None:
        assert_section_belongs_to_class(section=seats.section, school_class=school_class)
        if seats.is_full:
            found["section"] = SECTION_FULL
        if (roll_number := values.roll_number) is None:
            return
        earlier = self._roll_numbers.get((seats.section.pk, roll_number))
        if earlier is not None:
            found["roll_number"] = f"Row {earlier} has the same roll number in this section."
        elif roll_number in seats.roll_numbers:
            found["roll_number"] = ROLL_NUMBER_TAKEN

    def _enrollment_date(self, values: RowValues, found: dict[str, str]) -> datetime.date | None:
        """The day they joined, or the session's first day for one who joined in an earlier year."""
        admitted = values.student.get("admission_date")
        if admitted is None:
            return None
        session = self._lookups.session
        enrollment_date = max(admitted, session.start_date)
        try:
            assert_date_in_session(session=session, enrollment_date=enrollment_date)
        except DomainRuleViolation:
            found["admission_date"] = AFTER_SESSION
        return enrollment_date

    def _match_guardians(
        self, values: RowValues, found: dict[str, str], notes: dict[str, str]
    ) -> tuple[PlannedLink, ...]:
        links: list[PlannedLink] = []
        for person in values.guardians:
            try:
                match = self._lookups.guardians.resolve(person)
            except UnclearGuardian as unclear:
                found[person.prefix + unclear.column] = unclear.issue
                continue
            if links and _is_same_person(links[0].guardian, match.guardian):
                found[f"{person.prefix}first_name"] = BOTH_GUARDIANS_SAME
                continue
            if match.note:
                notes[person.prefix + match.column] = match.note
            links.append(PlannedLink(match.guardian, person.relationship))
        return tuple(links)

    def _take(
        self, values: RowValues, seats: SectionSeats, guardians: tuple[PlannedLink, ...]
    ) -> None:
        """Keep what this good row uses from the rows after it."""
        if number := _number(values.student):
            self._numbers[number] = values.row
        if identity := _identity(values.student):
            self._identities.setdefault(identity, values.row)
        seats.occupied += 1
        if values.roll_number is not None:
            self._roll_numbers[(seats.section.pk, values.roll_number)] = values.row
        for person, link in zip(values.guardians, guardians, strict=True):
            self._lookups.guardians.take(link.guardian, person)


def _is_same_person(first: PlannedGuardian, second: PlannedGuardian) -> bool:
    """Two new guardians of one row are not in the directory yet, so they are compared here."""
    if first is second:
        return True
    if first.national_id and first.national_id == second.national_id:
        return True
    return (first.name, first.phone) == (second.name, second.phone)
