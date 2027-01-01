"""The register's "today" is the school's date, not the server's UTC one (L158).

The clock stands at 21:00 UTC on `MARKING_DATE`: in Karachi it is already 02:00 on the next
day, `SCHOOL_TODAY`. New York covers the other side, a school whose date is behind UTC.
"""

from __future__ import annotations

import datetime
from zoneinfo import ZoneInfo

from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework import status

from apps.attendance import services, tasks
from apps.attendance.models import AttendanceStatus, StudentAttendance
from apps.attendance.tests.base import AttendanceAPITestCase
from apps.attendance.tests.factories import MARKING_DATE, StudentAttendanceFactory, grant
from core.jobs.models import BackgroundJob
from core.jobs.tests.base import run_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

ATTENDANCE = "/api/v1/student-attendance"
BULK_MARK = f"{ATTENDANCE}:bulk-mark"
CORRECTIONS = "/api/v1/attendance-corrections"
IMPORTS = "/api/v1/student-attendance-imports"
DAY = datetime.timedelta(days=1)
SCHOOL_TODAY = MARKING_DATE + DAY
SCHOOL_YESTERDAY = MARKING_DATE
NEW_YORK = ZoneInfo("America/New_York")


class SchoolAheadOfUtcTests(AttendanceAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        clock = school_clock(
            self.tenant, datetime.datetime.combine(SCHOOL_TODAY, datetime.time(hour=2))
        )
        clock.start()
        self.addCleanup(clock.stop)

    def mark(self, on_date: datetime.date):
        payload = {
            "section_id": str(self.section.pk),
            "attendance_date": on_date.isoformat(),
            "entries": [
                {"student_id": str(self.students[0].pk), "status": AttendanceStatus.PRESENT}
            ],
        }
        return self.client.post(BULK_MARK, payload, format="json")

    def row_on(self, on_date: datetime.date) -> StudentAttendance:
        with tenant_context(self.tenant.id):
            return StudentAttendanceFactory(
                tenant=self.tenant,
                student=self.students[0],
                section=self.section,
                academic_session=self.session,
                attendance_date=on_date,
                marked_by=self.user.pk,
            )

    def register_meta(self, on_date: datetime.date) -> dict:
        response = self.client.get(
            f"{ATTENDANCE}/register",
            {"section_id": str(self.section.pk), "date": on_date.isoformat()},
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return response.json()["meta"]

    def import_days(self, *days: datetime.date) -> dict:
        """The finished job's result for a file marking the first student present on each day."""
        grant(self.user, "attendance.student-attendance.import", scope=RecordScope.ALL)
        number = self.students[0].admission_number
        lines = ["admission_number,attendance_date,status"]
        lines += [f"{number},{day.isoformat()},present" for day in days]
        file = SimpleUploadedFile("register.csv", "\n".join(lines).encode(), "text/csv")
        response = run_on_commit(
            self,
            lambda: self.client.post(
                IMPORTS,
                {"file": file, "academic_session_id": str(self.session.pk)},
                format="multipart",
            ),
        )
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"]).result

    def test_the_schools_today_can_be_marked_and_its_tomorrow_cannot(self) -> None:
        marked = self.mark(SCHOOL_TODAY)
        ahead = self.mark(SCHOOL_TODAY + DAY)

        self.assertEqual(marked.status_code, status.HTTP_200_OK, marked.json())
        self.assertEqual(ahead.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_the_register_reads_today_open_and_yesterday_locked(self) -> None:
        today = self.register_meta(SCHOOL_TODAY)
        yesterday = self.register_meta(SCHOOL_YESTERDAY)

        self.assertEqual((today["markable"], today["is_locked"]), (True, False))
        self.assertTrue(yesterday["is_locked"])

    def test_yesterdays_row_takes_a_correction_not_a_new_mark(self) -> None:
        row = self.row_on(SCHOOL_YESTERDAY)

        read = self.client.get(f"{ATTENDANCE}/{row.pk}")
        remark = self.mark(SCHOOL_YESTERDAY)
        correction = self.client.post(
            CORRECTIONS,
            {
                "student_attendance_id": str(row.pk),
                "new_values": {"status": AttendanceStatus.ABSENT},
                "reason": "Marked present by mistake.",
            },
            format="json",
        )

        self.assertTrue(read.json()["data"]["is_locked"])
        self.assertEqual(remark.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(correction.status_code, status.HTTP_201_CREATED, correction.json())

    def test_my_registers_opens_on_the_schools_today(self) -> None:
        response = self.client.get(f"{ATTENDANCE}/my-registers")

        self.assertEqual(response.json()["meta"]["date"], SCHOOL_TODAY.isoformat())

    def test_the_nightly_sweep_locks_up_to_the_schools_yesterday(self) -> None:
        yesterday = self.row_on(SCHOOL_YESTERDAY)
        today = self.row_on(SCHOOL_TODAY)

        tasks.lock_expired_attendance()

        with tenant_context(self.tenant.id):
            yesterday.refresh_from_db()
            today.refresh_from_db()
        self.assertEqual((yesterday.is_locked, today.is_locked), (True, False))

    def test_an_import_goes_by_the_schools_today(self) -> None:
        """Today is written, tomorrow refused, and a row marked yesterday is already locked."""
        self.row_on(SCHOOL_YESTERDAY)

        result = self.import_days(SCHOOL_TODAY, SCHOOL_TODAY + DAY, SCHOOL_YESTERDAY)

        self.assertEqual(result["succeeded"], 1)
        future, locked = result["errors"]
        self.assertEqual((future["row"], locked["row"]), ("3", "4"))
        self.assertIn("future date", future["issue"])
        self.assertIn("correction request", locked["issue"])


class SchoolBehindUtcTests(AttendanceAPITestCase):
    def test_todays_register_stays_open_until_the_schools_midnight(self) -> None:
        """21:00 in New York is already the next day in UTC."""
        evening = datetime.datetime.combine(MARKING_DATE, datetime.time(hour=21))

        with (
            school_clock(self.tenant, evening, zone=NEW_YORK),
            tenant_context(self.tenant.id),
        ):
            self.assertFalse(services.is_locked(MARKING_DATE))
            issue = services.unmarkable_date_issue(
                on_date=MARKING_DATE + DAY, campus_id=self.campus.pk
            )

        self.assertEqual(issue, services.DateIssue(services.UNMARKABLE_FUTURE))
