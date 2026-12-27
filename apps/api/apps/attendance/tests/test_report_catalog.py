"""Attendance's reports in the reporting catalog: the same rows as `/reports/attendance-summary`."""

from __future__ import annotations

import datetime
from decimal import ROUND_HALF_UP, Decimal

from rest_framework.test import APIClient

from apps.attendance import reports
from apps.attendance.models import (
    AttendanceStatus,
    LeaveRequest,
    LeaveType,
    RequesterType,
    StaffAttendance,
    StaffAttendanceStatus,
    StudentAttendance,
)
from apps.attendance.tests.factories import (
    MARKING_DATE,
    CampusFactory,
    ClassFactory,
    PeriodFactory,
    SectionFactory,
    StaffFactory,
    StudentAttendanceFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from apps.attendance.tests.test_attendance_mode import DerivedDaysTestCase
from apps.attendance.tests.test_reports import REPORTS, ReportDataTestCase
from core.jobs.models import BackgroundJob
from core.rbac.models import RecordScope
from core.reports import options
from core.reports.tests.parity import CatalogParityTests, ParityCase, TileCase
from core.tenancy.context import tenant_context

CATALOG_URL = "/api/v1/reports"
VIEW = "attendance.report.view"
RUN = "reports.report.run"
EXPORT = "reports.report.export"
#: The endpoint's name for each filter that has another one there.
QUERY_NAMES = {"section": "section_id", "lesson_period": "period_id"}

PRESENT, ABSENT, LATE = AttendanceStatus.PRESENT, AttendanceStatus.ABSENT, AttendanceStatus.LATE


class AttendanceCatalogTestCase(ReportDataTestCase):
    """The base class's three students, and one of another campus's lower class at 60%."""

    def setUp(self) -> None:
        super().setUp()
        self.here = self.campus
        with tenant_context(self.tenant.id):
            self.there = CampusFactory(tenant=self.tenant)
            # Below the base class's level 6, and after its "Grade n" by name.
            self.lower_class = ClassFactory(tenant=self.tenant, name="Nursery", level=1)
            self.section_there = SectionFactory(
                tenant=self.tenant, school_class=self.lower_class, campus=self.there
            )
            student = StudentFactory(tenant=self.tenant, campus=self.there)
        for offset, status in enumerate([LATE, PRESENT, PRESENT, ABSENT, ABSENT]):
            self.row(student, status, on=self.day(offset), section=self.section_there)

    def day(self, offset: int) -> datetime.date:
        return self.start + datetime.timedelta(days=offset)

    def row(self, student, status, *, on, section=None, marked_by=None, **extra) -> None:
        with tenant_context(self.tenant.id):
            StudentAttendanceFactory(
                tenant=self.tenant,
                student=student,
                section=section or self.section,
                academic_session=self.session,
                attendance_date=on,
                status=status,
                late_minutes=5 if status == LATE else None,
                marked_by=marked_by or self.user.pk,
                **extra,
            )

    def new_student(self):
        with tenant_context(self.tenant.id):
            return StudentFactory(tenant=self.tenant, campus=self.here)

    def staff_day(self, staff) -> None:
        with tenant_context(self.tenant.id):
            StaffAttendance.objects.create(
                tenant=self.tenant,
                staff=staff,
                attendance_date=self.end,
                status=StaffAttendanceStatus.LATE,
                late_minutes=10,
                marked_by=self.user.pk,
            )

    def new_staff(self, campus, **fields):
        with tenant_context(self.tenant.id):
            return StaffFactory(tenant=self.tenant, campus=campus, **fields)

    def client_for(self, user) -> APIClient:
        client = APIClient()
        authenticate(client, user)
        return client

    def body(self, filters: dict | None = None) -> dict:
        period = {
            "name": "custom",
            "start_date": self.start.isoformat(),
            "end_date": self.end.isoformat(),
        }
        return {"filters": filters or {}, "period": period}

    def run_report(self, client, key: str, *, filters: dict | None = None):
        return client.post(f"{CATALOG_URL}/{key}:run", self.body(filters), format="json")

    def rows_of(self, client, key: str, *, filters: dict | None = None) -> list[dict]:
        response = self.run_report(client, key, filters=filters)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]["rows"]


class AttendanceCatalogParityTests(CatalogParityTests, AttendanceCatalogTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.row(
            self.new_student(),
            LATE,
            on=self.end,
            period=self.period,
            check_in_time=datetime.time(8, 20),
        )
        self.row(self.new_student(), ABSENT, on=self.end)
        with tenant_context(self.tenant.id):
            self.sick = LeaveType.objects.create(tenant=self.tenant, name="Sick", code="SICK")
            student_there = StudentFactory(tenant=self.tenant, campus=self.there)
        self._leave(self.students[0], self.day(0))
        self._leave(student_there, self.day(1))
        self.staff_day(self.teacher)
        self.staff_day(self.new_staff(self.there))

    def _leave(self, student, on: datetime.date) -> None:
        with tenant_context(self.tenant.id):
            LeaveRequest.objects.create(
                tenant=self.tenant,
                requester_type=RequesterType.STUDENT,
                student=student,
                submitted_by=self.user.pk,
                leave_type=self.sick,
                start_date=on,
                end_date=on,
                days_count=Decimal(1),
                reason="Fever.",
                created_by=self.user.pk,
                updated_by=self.user.pk,
            )

    def add_rows(self) -> None:
        student = self.new_student()
        self.row(student, ABSENT, on=self.start)
        self.row(student, LATE, on=self.end)
        self.staff_day(self.new_staff(self.here))
        self._leave(student, self.day(2))

    def parity_cases(self) -> list[ParityCase]:
        dates = {"start_date": self.start, "end_date": self.end}
        section = {"section": self.section.pk}
        student = frozenset({"kind", "student_id"})
        return [
            ParityCase(
                "attendance.daily-register",
                {"as_of": self.end},
                {**section, "lesson_period": self.period.pk},
                student | {"id"},
            ),
            ParityCase("attendance.student-summary", dates, section, student),
            ParityCase(
                "attendance.defaulters",
                dates,
                {**section, "threshold": Decimal("50.0")},
                student,
            ),
            ParityCase("attendance.student-late-arrivals", dates, section, student),
            ParityCase("attendance.staff-punctuality", dates, {}, frozenset({"kind", "staff_id"})),
            ParityCase("attendance.leave", dates, {}, student | {"id"}),
        ]

    def tile_cases(self) -> list[TileCase]:
        def absence_rate(rows, totals) -> dict[str, Decimal]:
            absent = sum(row["absent_days"] for row in rows)
            counted = absent + sum(row["present_days"] for row in rows)
            rate = Decimal(100 * absent) / counted
            return {"absence_rate": rate.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)}

        return [TileCase("attendance.today", absence_rate)]

    def _query(self, case: ParityCase) -> dict[str, str]:
        chosen = dict(case.filters)
        if (as_of := chosen.pop("as_of", None)) is not None:
            chosen |= {"start_date": as_of, "end_date": as_of}
        if (threshold := chosen.pop("threshold", None)) is not None:
            chosen["threshold"] = f"{threshold:.1f}"
        named = {QUERY_NAMES.get(name, name): str(value) for name, value in chosen.items()}
        return {"kind": case.key.removeprefix("attendance."), **named}

    def source_rows(self, client, case):
        response = client.get(REPORTS, self._query(case))
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def request_source_export(self, client, case):
        return client.post(REPORTS, self._query(case), format="json")


class AttendanceCatalogRunTests(AttendanceCatalogTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.reports")
        grant(self.user, RUN)

    def reader(self, *keys: str, **scope) -> APIClient:
        user = UserFactory(tenant=self.tenant)
        grant(user, RUN)
        grant(user, *keys, **scope)
        return self.client_for(user)

    def test_class_summary_shows_each_class_by_level(self) -> None:
        self.assertEqual(
            self.rows_of(self.client, "attendance.class-summary"),
            [
                {
                    "class_name": "Nursery",
                    "present_days": 3,
                    "absent_days": 2,
                    "late_days": 1,
                    "attendance_rate": 60.0,
                },
                # 11 of 14 counted days; the mean of the students' own rates would be 80.
                {
                    "class_name": self.school_class.name,
                    "present_days": 11,
                    "absent_days": 3,
                    "late_days": 2,
                    "attendance_rate": 78.6,
                },
            ],
        )

    def test_class_summary_filters_by_campus_and_class(self) -> None:
        # The same class at the other campus: neither filter alone leaves one group of rows.
        with tenant_context(self.tenant.id):
            same_class_there = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.there
            )
        self.row(self.new_student(), ABSENT, on=self.end, section=same_class_there)
        campus, school_class = {"campus": self.there.pk}, {"class": self.school_class.pk}

        def shown(filters: dict) -> list[tuple[str, int]]:
            rows = self.rows_of(self.client, "attendance.class-summary", filters=filters)
            return [(row["class_name"], row["absent_days"]) for row in rows]

        self.assertEqual(shown(campus), [("Nursery", 2), (self.school_class.name, 1)])
        self.assertEqual(shown(school_class), [(self.school_class.name, 4)])
        self.assertEqual(shown({**campus, **school_class}), [(self.school_class.name, 1)])

    def _day_in_two_classes(self) -> None:
        """Absent in the other campus's class first, then present in this one's: a half day."""
        moved = self.new_student()
        self.row(moved, ABSENT, on=self.end, section=self.section_there, period=self.periods[0])
        self.row(moved, PRESENT, on=self.end, period=self.periods[1])

    def test_class_summary_filters_keep_each_class_figures(self) -> None:
        self._day_in_two_classes()
        key = "attendance.class-summary"
        nursery, upper = self.rows_of(self.client, key)

        # The half day is the Nursery's, and adds nothing to the class above.
        self.assertEqual((nursery["present_days"], nursery["absent_days"]), (4, 2))
        self.assertEqual((upper["present_days"], upper["absent_days"]), (11, 3))
        for name, chosen, row in (
            ("class", self.lower_class, nursery),
            ("class", self.school_class, upper),
            ("campus", self.there, nursery),
            ("campus", self.here, upper),
        ):
            with self.subTest(name, row=row["class_name"]):
                shown = self.rows_of(self.client, key, filters={name: str(chosen.pk)})
                self.assertEqual(shown, [row])

    def test_class_summary_counts_only_rows_in_the_readers_campus(self) -> None:
        self._day_in_two_classes()
        client = self.reader(VIEW, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)

        (row,) = self.rows_of(client, "attendance.class-summary")

        # The other campus's lesson is not this reader's, so the day is a present one here.
        self.assertEqual((row["class_name"], row["present_days"]), (self.school_class.name, 12))

    def test_a_class_with_attendance_cannot_be_deleted_and_its_name_reused(self) -> None:
        """Two classes of one name would share a row's key when two periods are compared."""
        for resource in ("section", "class"):
            grant(self.user, f"school.{resource}.view", f"school.{resource}.delete")

        for path, record in (("sections", self.section_there), ("classes", self.lower_class)):
            with self.subTest(path):
                response = self.client.delete(f"/api/v1/{path}/{record.pk}")

                self.assertEqual(response.status_code, 422, response.content)
                with tenant_context(self.tenant.id):
                    record.refresh_from_db()
                self.assertIsNone(record.deleted_at)

    def test_class_summary_stays_in_the_readers_campus(self) -> None:
        client = self.reader(VIEW, scope=RecordScope.CAMPUS, scope_ref=self.there.pk)

        rows = self.rows_of(client, "attendance.class-summary")

        self.assertEqual([row["class_name"] for row in rows], ["Nursery"])

    def test_class_teacher_sees_only_their_sections(self) -> None:
        # Marked by the class teacher, in a section of the same class that is not theirs.
        self.row(
            self.new_student(),
            ABSENT,
            on=self.end,
            section=self.other_section,
            marked_by=self.teacher_user.pk,
        )
        grant(self.teacher_user, RUN)
        grant(self.teacher_user, VIEW, scope=RecordScope.ASSIGNED)
        teacher = self.client_for(self.teacher_user)

        students = self.rows_of(teacher, "attendance.student-summary")
        classes = self.rows_of(teacher, "attendance.class-summary")

        self.assertEqual(
            {row["admission_number"] for row in students},
            {student.admission_number for student in self.students},
        )
        self.assertEqual(
            [(row["class_name"], row["absent_days"]) for row in classes],
            [(self.school_class.name, 3)],
        )

    def test_staff_punctuality_shows_own_direct_reports_only(self) -> None:
        head_user = UserFactory(tenant=self.tenant)
        head = self.new_staff(self.here, user_id=head_user.pk)
        report = self.new_staff(self.here, reports_to=head)
        for staff in (report, head, self.teacher):
            self.staff_day(staff)
        grant(head_user, RUN)
        grant(head_user, VIEW, scope=RecordScope.ASSIGNED)

        rows = self.rows_of(self.client_for(head_user), "attendance.staff-punctuality")

        self.assertEqual([row["employee_number"] for row in rows], [report.employee_number])

    def test_defaulters_without_a_threshold_use_the_modules_default(self) -> None:
        with tenant_context(self.tenant.id):
            at_the_cutoff = StudentFactory(tenant=self.tenant, campus=self.here)
        for offset, status in enumerate([PRESENT, PRESENT, PRESENT, ABSENT]):
            self.row(at_the_cutoff, status, on=self.day(offset))

        def rates(**filters) -> list[float]:
            rows = self.rows_of(self.client, "attendance.defaulters", filters=filters)
            return sorted(row["attendance_rate"] for row in rows)

        self.assertEqual(rates(), [40.0, 60.0])
        self.assertEqual(rates(threshold="75.1"), [40.0, 60.0, 75.0])

    def _endpoint_takes(self, threshold: str) -> bool:
        response = self.client.get(
            REPORTS,
            {
                "kind": "defaulters",
                "start_date": self.start,
                "end_date": self.end,
                "threshold": threshold,
            },
        )
        return response.status_code == 200

    def test_a_threshold_the_endpoint_refuses_is_refused_before_a_job_is_made(self) -> None:
        grant(self.user, EXPORT)
        for threshold in ("150", "100.1", "-1", "50.55"):
            self.assertFalse(self._endpoint_takes(threshold), threshold)
            for action, extra in (("run", {}), ("export", {"format": "csv"})):
                with self.subTest(threshold, action=action):
                    response = self.client.post(
                        f"{CATALOG_URL}/attendance.defaulters:{action}",
                        {**self.body({"threshold": threshold}), **extra},
                        format="json",
                    )

                    self.assertEqual(response.status_code, 422, response.content)
                    fields = {detail["field"] for detail in response.json()["error"]["details"]}
                    self.assertEqual(fields, {"filters.threshold"})
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.exists())

    def test_the_limits_of_the_threshold_are_taken(self) -> None:
        for threshold in ("0", "50.5", "100"):
            with self.subTest(threshold):
                self.assertTrue(self._endpoint_takes(threshold))
                self.rows_of(self.client, "attendance.defaulters", filters={"threshold": threshold})


class ClassSummaryTests(AttendanceCatalogTestCase):
    def summary(self, start: datetime.date, end: datetime.date) -> list[tuple]:
        with tenant_context(self.tenant.id):
            rows = reports.class_summary(
                StudentAttendance.objects.alive(), start_date=start, end_date=end
            )
        return [
            (row["class_name"], row["present_days"], row["absent_days"], row["late_days"])
            for row in rows
        ]

    def test_class_summary_is_one_query_and_stops_at_the_limit(self) -> None:
        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            rows = reports.class_summary(
                StudentAttendance.objects.alive(), start_date=self.start, end_date=self.end, limit=1
            )

        self.assertEqual([row["class_name"] for row in rows], ["Nursery"])

    def test_class_summary_leaves_out_days_outside_the_range(self) -> None:
        self.assertEqual(
            self.summary(self.day(1), self.day(3)),
            [("Nursery", 2, 1, 0), (self.school_class.name, 6, 2, 1)],
        )

    def test_a_student_who_moved_class_counts_in_each(self) -> None:
        mover = self.new_student()
        self.row(mover, ABSENT, on=self.day(0), section=self.section_there)
        self.row(mover, ABSENT, on=self.day(1))

        self.assertEqual(
            self.summary(self.start, self.end),
            [("Nursery", 3, 3, 1), (self.school_class.name, 11, 4, 2)],
        )


class PeriodModeClassSummaryTests(DerivedDaysTestCase):
    def summary(self) -> list[tuple]:
        with tenant_context(self.tenant.id):
            rows = reports.class_summary(
                StudentAttendance.objects.alive(), start_date=MARKING_DATE, end_date=MARKING_DATE
            )
        return [
            (
                row["class_name"],
                row["present_days"],
                row["absent_days"],
                row["late_days"],
                row["attendance_rate"],
            )
            for row in rows
        ]

    def test_class_summary_counts_days_not_lessons(self) -> None:
        late, absent, half_day = self.students
        self.periods_of(late, MARKING_DATE, LATE, PRESENT, lates=[(0, 7)])
        self.periods_of(absent, MARKING_DATE, ABSENT, ABSENT)
        self.periods_of(half_day, MARKING_DATE, PRESENT, ABSENT)

        self.assertEqual(self.summary(), [(self.school_class.name, 2, 1, 1, Decimal("66.7"))])

    def test_a_day_marked_in_two_classes_belongs_to_its_daily_row(self) -> None:
        student = self.students[0]
        self.periods_of(student, MARKING_DATE, ABSENT)
        with tenant_context(self.tenant.id):
            nursery = ClassFactory(tenant=self.tenant, name="Nursery", level=1)
            StudentAttendanceFactory(
                tenant=self.tenant,
                student=student,
                section=SectionFactory(
                    tenant=self.tenant, school_class=nursery, campus=self.campus
                ),
                academic_session=self.session,
                attendance_date=MARKING_DATE,
                status=PRESENT,
                marked_by=self.user.pk,
            )

        self.assertEqual(self.summary(), [("Nursery", 1, 0, 0, Decimal("100.0"))])


class LessonPeriodOptionTests(AttendanceCatalogTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            PeriodFactory(tenant=self.tenant, sequence=5, name="Recess", is_break=True)
            for campus, name in ((self.here, "Prep"), (self.there, "Assembly")):
                PeriodFactory(tenant=self.tenant, sequence=6, name=name, campus=campus)

    def labels(self, user, search: str = "") -> list[str]:
        with tenant_context(self.tenant.id):
            found = options.search(
                "lesson-period", user=user, permission=VIEW, search=search, limit=20
            )
        return [option.label for option in found]

    def test_a_campus_reader_picks_its_own_and_the_schools_lessons(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, VIEW, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)
        whole_school = [period.name for period in self.periods]

        self.assertEqual(self.labels(reader), [*whole_school, f"Prep ({self.here.name})"])
        self.assertEqual(self.labels(reader, "prep"), [f"Prep ({self.here.name})"])

    def test_a_class_teacher_picks_lessons_of_the_campuses_they_teach_in(self) -> None:
        grant(self.teacher_user, VIEW, scope=RecordScope.ASSIGNED)
        whole_school = [period.name for period in self.periods]
        prep, assembly = f"Prep ({self.here.name})", f"Assembly ({self.there.name})"

        self.assertEqual(self.labels(self.teacher_user), [*whole_school, prep])

        with tenant_context(self.tenant.id):
            self.section_there.class_teacher_staff_id = self.teacher.pk
            self.section_there.save(update_fields=["class_teacher_staff_id"])
        self.assertEqual(self.labels(self.teacher_user), [*whole_school, assembly, prep])

    def test_lessons_need_the_reports_key_and_stay_in_the_school(self) -> None:
        nobody, other_tenant = UserFactory(tenant=self.tenant), TenantFactory()
        with tenant_context(other_tenant.id):
            theirs = PeriodFactory(tenant=other_tenant, sequence=1)

        self.assertEqual(self.labels(nobody), [])
        with tenant_context(self.tenant.id):
            found = [
                options.resolve("lesson-period", user=self.user, permission=VIEW, id=pk)
                for pk in (self.period.pk, theirs.pk)
            ]
        self.assertEqual([option and option.label for option in found], [self.period.name, None])
