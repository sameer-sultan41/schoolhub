"""`register_progress` and the home page's attendance figure."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.attendance.models import AttendanceStatus
from apps.attendance.register import RegisterProgress, register_progress
from apps.attendance.tests.factories import (
    MARKING_DATE,
    CampusFactory,
    SectionFactory,
    StudentAttendanceFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    UserFactory,
    configure_academic,
    disable_feature,
    grant,
    holiday,
)
from apps.attendance.tests.test_attendance_mode import ModeTestCase, PeriodModeTestCase
from apps.school_organization.models import SessionStatus
from core.rbac.models import RecordScope
from core.reports.tiles import TileContext, tiles
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

VIEW = "attendance.report.view"
PRESENT, ABSENT = AttendanceStatus.PRESENT, AttendanceStatus.ABSENT
ON_LEAVE = AttendanceStatus.ON_LEAVE


class ProgressMixin:
    def setUp(self) -> None:
        super().setUp()
        grant(self.user, VIEW)

    def progress(self, user=None, *, on_date=MARKING_DATE) -> tuple[int, int]:
        """The registers complete, and the registers due."""
        with tenant_context(self.tenant.id):
            found = register_progress(user=user or self.user, permission=VIEW, on_date=on_date)
        return found.marked, found.expected

    def row(self, student, status=PRESENT, *, period=None, on=MARKING_DATE) -> None:
        with tenant_context(self.tenant.id):
            StudentAttendanceFactory(
                tenant=self.tenant,
                student=student,
                section=self.section,
                academic_session=self.session,
                attendance_date=on,
                period=period,
                status=status,
                marked_by=self.user.pk,
            )

    def section_with_student(self, campus):
        with tenant_context(self.tenant.id):
            section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=campus
            )
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=StudentFactory(tenant=self.tenant, campus=campus),
                academic_session=self.session,
                school_class=self.school_class,
                section=section,
            )
        return section

    def other_campus(self):
        with tenant_context(self.tenant.id):
            return CampusFactory(tenant=self.tenant)

    def reader(self, **scope):
        user = UserFactory(tenant=self.tenant)
        grant(user, VIEW, **scope)
        return user


class DailyProgressTests(ProgressMixin, ModeTestCase):
    def test_a_register_is_marked_once_every_student_is(self) -> None:
        # `other_section` has no students, so only one register is due.
        self.row(self.students[0])
        self.row(self.students[1], ABSENT)
        self.assertEqual(self.progress(), (0, 1))

        self.row(self.students[2])
        self.assertEqual(self.progress(), (1, 1))

    def test_a_student_on_leave_is_not_waited_for(self) -> None:
        for student in self.students[:2]:
            self.row(student)
        self.row(self.students[2], ON_LEAVE)

        self.assertEqual(self.progress(), (1, 1))

    def test_unmarked_registers_exclude_holidays(self) -> None:
        self.section_with_student(self.other_campus())
        self.assertEqual(self.progress(), (0, 2))

        today = MARKING_DATE.isoformat()
        closed_here = holiday(today, "Founders Day", campus_id=self.campus.pk)
        configure_academic(self.tenant, holidays=[closed_here])
        self.assertEqual(self.progress(), (0, 1))

        configure_academic(self.tenant, holidays=[holiday(today, "Eid")])
        self.assertEqual(self.progress(), (0, 0))

    def test_a_non_working_day_expects_none(self) -> None:
        others = [day for day in range(7) if day != MARKING_DATE.weekday()]
        configure_academic(self.tenant, working_days=others)

        self.assertEqual(self.progress(), (0, 0))

    def test_a_day_outside_an_open_session_expects_none(self) -> None:
        after = self.session.end_date + datetime.timedelta(days=1)
        self.assertEqual(self.progress(on_date=after), (0, 0))

        with tenant_context(self.tenant.id):
            self.session.status = SessionStatus.CLOSED
            self.session.save(update_fields=["status"])
        self.assertEqual(self.progress(), (0, 0))

    def test_each_scope_counts_its_own_sections(self) -> None:
        there = self.other_campus()
        for _ in range(2):
            self.section_with_student(there)
        grant(self.teacher_user, VIEW, scope=RecordScope.ASSIGNED)

        campus_reader = self.reader(scope=RecordScope.CAMPUS, scope_ref=there.pk)
        self.assertEqual(self.progress(), (0, 3))
        self.assertEqual(self.progress(campus_reader), (0, 2))
        self.assertEqual(self.progress(self.teacher_user), (0, 1))
        self.assertEqual(self.progress(UserFactory(tenant=self.tenant)), (0, 0))

    def test_constant_number_of_queries(self) -> None:
        self.progress()  # fills the caches of the person's keys
        with CaptureQueriesContext(connection) as few:
            self.progress()
        for _ in range(3):
            self.section_with_student(self.campus)
        with CaptureQueriesContext(connection) as many:
            self.assertEqual(self.progress(), (0, 4))

        self.assertEqual(len(many), len(few))


class PeriodProgressTests(ProgressMixin, PeriodModeTestCase):
    def test_period_mode_counts_lessons(self) -> None:
        # Three lessons today. The fourth period has none, and recess is a break.
        self.assertEqual(self.progress(), (0, 3))

        for student in self.students:
            self.row(student, period=self.p1)
            self.row(student, period=self.p4)
        self.row(self.students[0], period=self.p2)

        self.assertEqual(self.progress(), (1, 3))

    def test_only_lessons_in_force_that_day_count(self) -> None:
        day = datetime.timedelta(days=1)
        # Replaced from this date, starting tomorrow, and on another weekday.
        self.publish(self.p4, self.slot_teacher, effective_to=MARKING_DATE)
        self.publish(self.p4, self.slot_teacher, effective_from=MARKING_DATE + day)
        self.publish(self.p1, self.slot_teacher, on_date=MARKING_DATE + day)
        self.publish(self.recess, self.slot_teacher)
        self.assertEqual(self.progress(), (0, 3))

        self.publish(
            self.p4, self.slot_teacher, effective_from=MARKING_DATE, effective_to=MARKING_DATE + day
        )
        self.assertEqual(self.progress(), (0, 4))

    def test_a_daily_mark_completes_no_lesson(self) -> None:
        for student in self.students:
            self.row(student)

        self.assertEqual(self.progress(), (0, 3))

    def test_a_student_on_leave_is_waited_for_in_no_lesson(self) -> None:
        self.row(self.students[0], ON_LEAVE)
        for student in self.students[1:]:
            self.row(student, period=self.p1)

        self.assertEqual(self.progress(), (1, 3))

    def test_nothing_is_due_while_the_timetable_is_off(self) -> None:
        disable_feature(self.tenant, "module.timetable")

        self.assertEqual(self.progress(), (0, 0))


class AttendanceTodayTests(ProgressMixin, ModeTestCase):
    def today(self) -> dict:
        tile = tiles.get("attendance.today")
        with tenant_context(self.tenant.id):
            return tile.value(
                TileContext(user=self.user, tenant=self.tenant, view_key=tile.view_key)
            )

    def test_attendance_today_uses_school_date(self) -> None:
        yesterday = MARKING_DATE - datetime.timedelta(days=1)
        for student in self.students:
            self.row(student, on=yesterday)
        self.row(self.students[0], ABSENT)
        self.row(self.students[1], PRESENT)

        # 02:00 in Karachi is still yesterday in UTC.
        two_in_the_morning = datetime.datetime.combine(MARKING_DATE, datetime.time(2))
        with school_clock(self.tenant, two_in_the_morning):
            figures = self.today()

        self.assertEqual(figures, {"absence_rate": Decimal("50.0"), "unmarked_registers": 1})

    def test_leave_and_excused_days_are_not_in_the_rate(self) -> None:
        for student, status in zip(
            self.students, (ABSENT, ON_LEAVE, AttendanceStatus.EXCUSED), strict=True
        ):
            self.row(student, status)

        self.assertEqual(self.today()["absence_rate"], Decimal("100.0"))

    def test_there_is_no_rate_before_anyone_is_marked(self) -> None:
        self.assertEqual(self.today(), {"absence_rate": None, "unmarked_registers": 1})

    def test_unmarked_is_due_less_marked(self) -> None:
        self.assertEqual(RegisterProgress(marked=2, expected=5).unmarked, 3)
