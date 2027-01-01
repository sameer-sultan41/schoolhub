"""The registers: who marks a section on a date, its roster, the caller's own, and the staff's.

**One predicate, ``may_mark_register``**, answers "may this user mark this
section's register for this date (and period)". The register read, `my-registers`,
`:bulk-mark` and a late register all ask it, so the screen a teacher is shown and the submission
the server accepts cannot disagree about who marks.

Period mode (ADR-0028) widens §11's markers: the teacher who holds the
section's lesson in that period on that date — a confirmed substitute
*replacing* the absent teacher — besides the class teacher and `all`/`campus`
scope. "Who holds it that date" is always the version-aware, cover-aware
timetable (`services.effective_lessons`), never today's grid.
"""

from __future__ import annotations

import datetime
import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING

from django.db.models import Count, Exists, OuterRef, Q
from django.http import Http404
from django.shortcuts import get_object_or_404

from apps.attendance import services
from apps.attendance.models import (
    AttendanceStatus,
    CorrectionStatus,
    LateRegister,
    LeaveRequest,
    LeaveStatus,
    RequesterType,
    StaffAttendance,
    StaffAttendanceStatus,
    StudentAttendance,
)
from apps.school_organization import calendar
from apps.school_organization.models import Section
from apps.school_organization.services import LOCKED_SESSION_STATES, SECTION_SCOPE
from apps.staff_management.models import EmploymentStatus, Staff
from apps.staff_management.services import STAFF_SCOPE
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from apps.timetable.slots.services import lesson_keys, teacher_slots_for
from core.api.exceptions import DomainRuleViolation
from core.rbac.models import RecordScope
from core.rbac.names import user_names
from core.rbac.permissions import AnyOf, scope_queryset, scopes_for
from core.tenancy.features import is_feature_enabled

if TYPE_CHECKING:
    from django.db.models import QuerySet

    from apps.school_organization.models import AcademicSession, Department
    from apps.timetable.models import Period

# The key that marks a register. The views declare it for `register`, `my-registers`
# and `:bulk-mark`, and the marker check reads the scopes of the roles granting it.
STUDENT_ATTENDANCE_MARK = "attendance.student-attendance.mark"


def caller_staff_ids(user) -> set[uuid.UUID]:
    """The caller's own active `Staff` rows, whatever their record scope."""
    return set(
        Staff.objects.alive()
        .filter(user_id=user.pk, employment_status=EmploymentStatus.ACTIVE)
        .values_list("pk", flat=True)
    )


def may_mark_register(
    *,
    user,
    section: Section,
    on_date: datetime.date,
    period: Period | None,
    lessons: dict | None = None,
) -> bool:
    """§11 as amended by ADR-0028 — who may mark this section's register.

    1. `all` scope; `campus` scope on the section's campus;
    2. with `assigned` scope, the section's class teacher;
    3. with `assigned` scope and a `period`, the teacher of the section's lesson
       in that period on `on_date`. A confirmed substitute replaces the absent
       teacher, who may not mark it.

    Each scope is read from the roles that grant `STUDENT_ATTENDANCE_MARK` only
    (`scopes_for`), so an `all` role for another key does not let a teacher mark a
    section they are not assigned to.

    `own` alone marks nothing, since a student marking their own register is not
    a workflow §5 describes. Whether a period fits the mode is the service's
    gate (``services.assert_register_period``), not this predicate's.

    `lessons` is ``services.effective_lessons`` for this section and date, when
    the caller has already read it in the request's session; otherwise the
    session is the one containing the date.
    """
    grant = _scope_grant(scopes_for(user, STUDENT_ATTENDANCE_MARK), section)
    if grant is not None:
        return grant
    staff_ids = caller_staff_ids(user)
    if section.class_teacher_staff_id in staff_ids:
        return True
    if period is None:
        return False
    if lessons is None:
        session = services.session_for_date(on_date)
        if session is None:
            return False
        lessons = services.effective_lessons(
            session=session, section_ids=[section.pk], on_date=on_date
        )
    lesson = lessons.get((section.pk, period.pk))
    return lesson is not None and lesson.teacher_id in staff_ids


def section_for_marking(
    pk,
    *,
    user,
    session: AcademicSession,
    on_date: datetime.date,
    period: Period | None,
    refuse_assigned_with_422: bool,
) -> tuple[Section, dict | None]:
    """Resolve the section a register is read or marked for, if the caller may mark it.

    Returns the section and, for a period register, the section's lessons that
    date in the request's one resolved `session`: the marker check and the
    service's gate both read them, so the timetable is read once and both read
    the same session. A session that does not contain the date is refused
    first (422 on `academic_session_id`).

    One resolution for `register`, `:bulk-mark` and a late register, decided by
    ``may_mark_register`` (which holds the campus line itself), so neither can
    disagree with the other or with `my-registers` — a caller with a campus
    role *and* an `assigned` role reaches every section either one grants.

    The section is not resolved through ``scope_queryset``: `Section` has no
    `filter_assigned_to_user`, so an `assigned` class teacher would reach none.

    A refused section is a 404, never a 403 (AGENTS.md invariant 2), with one
    exception: a submission keeps its 422 on `section_id` for a caller holding
    `assigned` scope on the marking key, for whom the refusal is "not your
    register", not "not there".
    """
    section = get_object_or_404(Section.objects.alive(), pk=pk)
    lessons = None
    if period is not None:
        services.assert_session_contains(session=session, on_date=on_date)
        lessons = services.effective_lessons(
            session=session, section_ids=[section.pk], on_date=on_date
        )
    if may_mark_register(
        user=user, section=section, on_date=on_date, period=period, lessons=lessons
    ):
        return section, lessons
    marking_scopes = scopes_for(user, STUDENT_ATTENDANCE_MARK)
    if refuse_assigned_with_422 and RecordScope.ASSIGNED in marking_scopes:
        raise DomainRuleViolation({"section_id": services.NOT_ASSIGNED_TO_SECTION})
    raise Http404


def _scope_grant(scopes: dict, section: Section) -> bool | None:
    """True or False when record scope alone decides; None when the assignment rules do."""
    if RecordScope.ALL in scopes:
        return True
    if section.campus_id in {ref for ref in scopes.get(RecordScope.CAMPUS, []) if ref}:
        return True
    if RecordScope.ASSIGNED not in scopes:
        return False
    return None


def register_for(
    *,
    section: Section,
    session: AcademicSession,
    on_date: datetime.date,
    period: Period | None,
) -> list[dict]:
    """One row per rostered student, in `roster_enrollments` order, with the date's record merged.

    Records are matched on (student, date, period), not on section — the key the
    unique indexes and ``bulk_mark_student_attendance`` use — so a student moved
    into this section today still shows the mark they already have. `on_leave`
    reads the daily row, which is what approved leave writes in either mode.
    """
    enrollments = services.roster_enrollments(section=section, session=session)
    rows = (
        StudentAttendance.objects.alive()
        .filter(
            Q(period=period) | Q(period__isnull=True, status=AttendanceStatus.ON_LEAVE),
            student_id__in=[enrollment.student_id for enrollment in enrollments],
            attendance_date=on_date,
        )
        .select_related("student", "section", "academic_session", "period")
    )
    period_id = period.pk if period is not None else None
    records: dict[uuid.UUID, StudentAttendance] = {}
    on_leave: set[uuid.UUID] = set()
    for row in rows:
        if row.period_id == period_id:
            records[row.student_id] = row
        if row.period_id is None and row.status == AttendanceStatus.ON_LEAVE:
            on_leave.add(row.student_id)

    return [
        {
            "student": enrollment.student,
            "roll_number": enrollment.roll_number,
            "record": records.get(enrollment.student_id),
            "on_leave": enrollment.student_id in on_leave,
        }
        for enrollment in enrollments
    ]


def waiting_late_register(
    *, section: Section, on_date: datetime.date, period: Period | None
) -> dict | None:
    """The register's pending approval request, as the screen shows it, or None."""
    waiting = (
        LateRegister.objects.alive()
        .filter(
            section=section,
            attendance_date=on_date,
            period=period,
            status=CorrectionStatus.PENDING,
        )
        .first()
    )
    if waiting is None:
        return None
    return {
        "id": str(waiting.pk),
        "requested_by": str(waiting.requested_by),
        "requested_by_name": user_names({waiting.requested_by}).get(waiting.requested_by),
        "created_at": waiting.created_at.isoformat(),
    }


def register_meta(
    *,
    section: Section,
    session: AcademicSession,
    on_date: datetime.date,
    period: Period | None = None,
) -> dict:
    """`meta` for the register: the mode, the lock, and why it is read-only if it is.

    `markable` is about the *date* only: false where `assert_markable_date` or a
    closed session would refuse every row, so the screen renders read-only
    rather than failing on submit. `is_locked` says the
    date is past the lock window: a saved row then takes a correction, and the
    unmarked rows are sent for approval. `late_register` is the request already
    waiting, if there is one.
    """
    issue = services.unmarkable_date_issue(on_date=on_date, campus_id=section.campus_id)
    closed = services.UNMARKABLE_SESSION_CLOSED if session.status in LOCKED_SESSION_STATES else None
    reason = issue.reason if issue is not None else closed
    return {
        "attendance_mode": services.attendance_mode(),
        "is_locked": services.is_locked(on_date),
        "markable": reason is None,
        "unmarkable_reason": reason,
        "holiday_name": issue.holiday_name if issue is not None else None,
        "late_register": waiting_late_register(section=section, on_date=on_date, period=period),
    }


def my_registers(*, user, session: AcademicSession, on_date: datetime.date) -> list[dict]:
    """The registers the caller marks on `on_date`, resolved from their own `Staff` rows.

    From the caller's staff rows whatever their scope, so an `all`-scoped class
    teacher gets their own sections rather than an empty list or every section.

    - Daily mode: the sections they class-teach.
    - Period mode: the lessons they teach that day (``teacher_slots_for``, less
      any a confirmed substitute took from them), plus every lesson that day of
      the sections they class-teach. One entry per (section, period).

    Each entry satisfies an assignment rule of ``may_mark_register`` by
    construction, and record scope is applied the same way, so `:bulk-mark`'s
    marker and scope check accepts every entry. Its date and session checks are
    not applied here: a future date, a holiday or a date outside every session
    can still list entries.

    A bounded number of queries whatever the number of sections or lessons, plus
    the scope lookup (the marking key's, as `may_mark_register` reads it), which is
    cached per user.
    """
    staff_ids = caller_staff_ids(user)
    if not staff_ids:
        return []
    class_taught = list(
        Section.objects.alive()
        .filter(class_teacher_staff_id__in=staff_ids, is_active=True)
        .select_related("school_class")
    )
    registers: list[tuple[Section, Period | None]]
    if services.attendance_mode() == services.ATTENDANCE_MODE_PERIOD:
        registers = list(
            _lessons_marked_by(
                staff_ids=staff_ids, class_taught=class_taught, session=session, on_date=on_date
            )
        )
    else:
        registers = [(section, None) for section in class_taught]

    scopes = scopes_for(user, STUDENT_ATTENDANCE_MARK)
    registers = [
        (section, period)
        for section, period in registers
        if _scope_grant(scopes, section) is not False
    ]
    if not registers:
        return []

    roster = list(
        StudentEnrollment.objects.alive()
        .filter(
            section__in={section.pk for section, _ in registers},
            academic_session=session,
            status=EnrollmentStatus.ACTIVE,
            student__deleted_at__isnull=True,
        )
        .values_list("section_id", "student_id")
    )
    period_ids = {period.pk for _, period in registers if period is not None}
    marked = set(
        StudentAttendance.objects.alive()
        .filter(
            Q(period_id__in=period_ids) if period_ids else Q(period__isnull=True),
            attendance_date=on_date,
            student_id__in=[student_id for _, student_id in roster],
        )
        .values_list("student_id", "period_id")
    )
    students_of: dict[uuid.UUID, list[uuid.UUID]] = {}
    for section_id, student_id in roster:
        students_of.setdefault(section_id, []).append(student_id)

    entries = []
    for section, period in registers:
        students = students_of.get(section.pk, [])
        period_id = period.pk if period is not None else None
        entries.append(
            {
                "section_id": section.pk,
                "section_name": section.name,
                "class_name": section.school_class.name,
                "campus_id": section.campus_id,
                "period_id": period_id,
                "period_name": period.name if period is not None else None,
                "start_time": period.start_time if period is not None else None,
                "end_time": period.end_time if period is not None else None,
                "marked_count": sum(1 for s in students if (s, period_id) in marked),
                "roster_count": len(students),
            }
        )
    # By start time (daily registers have none), then section name, then class.
    entries.sort(
        key=lambda entry: (
            entry["start_time"] is None,
            entry["start_time"] or datetime.time.min,
            entry["section_name"],
            entry["class_name"],
        )
    )
    return entries


@dataclass(frozen=True)
class RegisterProgress:
    """How many of the registers due on a day are complete."""

    marked: int
    expected: int

    @property
    def unmarked(self) -> int:
        return self.expected - self.marked


NO_REGISTERS = RegisterProgress(marked=0, expected=0)


def register_progress(*, user, permission: str | AnyOf, on_date: datetime.date) -> RegisterProgress:
    """The registers due on `on_date` in the sections `user` reaches under `permission`.

    Daily mode expects one register per section, period mode one per lesson. A register is
    marked once every student on its roster has a row, as the `my-registers` screen shows it.
    Students on approved leave are not waited for, and a register with nobody left to mark is
    not expected. Neither is one `:bulk-mark` would refuse: on a holiday or non-working day of
    the section's campus, outside an open session, or per period without the timetable module.

    `assigned` scope means class-taught sections, as in the attendance reports. A fixed number
    of queries whatever the number of sections.
    """
    session = services.session_for_date(on_date)
    if (
        session is None
        or not session.start_date <= on_date <= session.end_date
        or session.status in LOCKED_SESSION_STATES
    ):
        return NO_REGISTERS
    by_period = services.attendance_mode() == services.ATTENDANCE_MODE_PERIOD
    if by_period and not is_feature_enabled(
        services.TIMETABLE_FEATURE, tenant_id=session.tenant_id
    ):
        return NO_REGISTERS

    campus_of = dict(
        scope_queryset(
            Section.objects.alive().filter(is_active=True),
            user,
            permission=permission,
            assigned_filter=_class_taught,
            **SECTION_SCOPE,
        ).values_list("pk", "campus_id")
    )
    days = calendar.working_day_map((on_date, campus_id) for campus_id in set(campus_of.values()))
    open_sections = [pk for pk, campus_id in campus_of.items() if days[(on_date, campus_id)][0]]
    if not open_sections:
        return NO_REGISTERS

    on_leave = StudentAttendance.objects.alive().filter(
        student_id=OuterRef("student_id"),
        attendance_date=on_date,
        period__isnull=True,
        status=AttendanceStatus.ON_LEAVE,
    )
    roster = (
        StudentEnrollment.objects.alive()
        .filter(
            ~Exists(on_leave),
            section__in=open_sections,
            academic_session=session,
            status=EnrollmentStatus.ACTIVE,
            student__deleted_at__isnull=True,
        )
        .order_by()
    )
    to_mark = dict(
        roster.values("section_id")
        .annotate(students=Count("student_id", distinct=True))
        .values_list("section_id", "students")
    )
    registers: set[tuple[uuid.UUID, uuid.UUID | None]]
    if by_period:
        registers = {*lesson_keys(session=session, section_ids=list(to_mark), on_date=on_date)}
    else:
        registers = {(section_id, None) for section_id in to_mark}

    # By the student's section today, not the row's: a moved student keeps their mark.
    done = {
        (section_id, period_id): students
        for section_id, period_id, students in roster.filter(
            student__attendance__deleted_at__isnull=True,
            student__attendance__attendance_date=on_date,
            student__attendance__period__isnull=not by_period,
        )
        .values("section_id", "student__attendance__period_id")
        .annotate(students=Count("student_id", distinct=True))
        .values_list("section_id", "student__attendance__period_id", "students")
    }
    marked = sum(done.get(key, 0) >= to_mark[key[0]] for key in registers)
    return RegisterProgress(marked=marked, expected=len(registers))


def _class_taught(sections: QuerySet[Section], user) -> QuerySet[Section]:
    return sections.filter(class_teacher_staff_id__in=caller_staff_ids(user))


def staff_register(
    *,
    user,
    permission: str | AnyOf,
    on_date: datetime.date,
    department: Department | None = None,
) -> list[dict]:
    """The staff register for `on_date`: every active staff member the caller may see, by name.

    Scoped by the roles granting `permission`, the register route's own (marking)
    key, the way `/staff-attendance` scopes a read (`all`, `campus` on the staff's
    campus, `own` their own row, `assigned` their reports). Staff who had not joined
    by `on_date` are left out. Each entry carries the date's record, if marked,
    and `on_leave`: approved leave covers the date, or the record says so.

    Three queries whatever the number of staff, plus the scope lookup.
    """
    staff_rows = Staff.objects.alive().filter(
        employment_status=EmploymentStatus.ACTIVE, joining_date__lte=on_date
    )
    if department is not None:
        staff_rows = staff_rows.filter(department=department)
    staff = list(
        scope_queryset(staff_rows, user, permission=permission, **STAFF_SCOPE)
        .select_related("department")
        .order_by("last_name", "first_name", "pk")
    )
    if not staff:
        return []

    staff_ids = [member.pk for member in staff]
    records = {
        row.staff_id: row
        for row in StaffAttendance.objects.alive()
        .filter(staff_id__in=staff_ids, attendance_date=on_date)
        .select_related("staff")
    }
    on_approved_leave = set(
        LeaveRequest.objects.alive()
        .filter(
            requester_type=RequesterType.STAFF,
            status=LeaveStatus.APPROVED,
            staff_id__in=staff_ids,
            start_date__lte=on_date,
            end_date__gte=on_date,
        )
        .values_list("staff_id", flat=True)
    )

    entries = []
    for member in staff:
        record = records.get(member.pk)
        on_leave = member.pk in on_approved_leave or (
            record is not None and record.status == StaffAttendanceStatus.ON_LEAVE
        )
        entries.append({"staff": member, "record": record, "on_leave": on_leave})
    return entries


def _lessons_marked_by(
    *,
    staff_ids: set[uuid.UUID],
    class_taught: list[Section],
    session: AcademicSession,
    on_date: datetime.date,
) -> list[tuple[Section, Period]]:
    """Period mode's registers for these staff on `on_date`, one per (section, period).

    Their own lessons that day, where cover has not handed the lesson to someone
    else (``teacher_slots_for`` keeps a covered cell in the absent teacher's
    list, with its override), plus every lesson of the sections they class-teach.
    Sections are re-read alive and active, with their class, in one query.
    """
    taught = services.lesson_cells(
        *teacher_slots_for(staff_ids=staff_ids, session=session, on_date=on_date),
        on_date=on_date,
    )
    cells = {key: cell for key, cell in taught.items() if cell.teacher_id in staff_ids}
    if class_taught:
        cells.update(
            services.effective_lessons(
                session=session,
                section_ids=[section.pk for section in class_taught],
                on_date=on_date,
            )
        )
    if not cells:
        return []
    sections = {
        section.pk: section
        for section in Section.objects.alive()
        .filter(pk__in={section_id for section_id, _ in cells}, is_active=True)
        .select_related("school_class")
    }
    return [
        (sections[section_id], cell.slot.period)
        for (section_id, _), cell in cells.items()
        if section_id in sections
    ]
