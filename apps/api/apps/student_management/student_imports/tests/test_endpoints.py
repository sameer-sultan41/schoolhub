"""`POST /student-imports`: a check run, its refusals and its report."""

from __future__ import annotations

from unittest import mock

from apps.platform_admin.tests.test_quotas import on_plan
from apps.school_organization.models import SessionStatus
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    TenantFactory,
    grant_default_role,
)
from apps.student_management.models import (
    EmergencyContact,
    Guardian,
    Student,
    StudentEnrollment,
    StudentGuardian,
)
from apps.student_management.student_imports import report, rows
from apps.student_management.student_imports import tasks as import_tasks
from apps.student_management.student_imports.columns import IMPORT_JOB
from apps.student_management.student_imports.tests.base import (
    ROW,
    SECOND_GUARDIAN,
    URL,
    StudentImportTestCase,
    child,
    csv_file,
)
from apps.student_management.tasks import import_students_task
from apps.student_management.tests.factories import StudentFactory
from core.audit.models import AuditLog
from core.imports import tabular
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import IMPORT_FILE_KEY, create_job
from core.jobs.tests.base import assert_sent_on_commit
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantCounter, TenantFeatureOverride


class CheckRunTests(StudentImportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_import()

    def assert_refused(self, response, *, status: int, text: str) -> None:
        self.assertEqual(response.status_code, status, response.content)
        self.assertIn(text, response.content.decode())
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.exists())

    def save_row_student(self) -> None:
        """The student of `ROW` is already at the school."""
        with tenant_context(self.tenant.id):
            StudentFactory(
                tenant=self.tenant,
                campus=self.campus,
                admission_number="GR-7",
                **{name: ROW[name] for name in ("first_name", "last_name", "date_of_birth")},
            )

    def test_a_check_creates_nothing(self) -> None:
        job = self.job(csv_file(SECOND_GUARDIAN, child("Bilal"), child("Sana", gender="girl")))

        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        counts = {name: job.result[name] for name in ("total", "succeeded", "failed", "skipped")}
        self.assertEqual(counts, {"total": 3, "succeeded": 2, "failed": 1, "skipped": 0})
        self.assertIs(job.result["check_only"], True)
        self.assertEqual(job.result["guardians_created"], 2)
        self.assertEqual(job.result["guardians_linked"], 0)
        with tenant_context(self.tenant.id):
            for model in (
                Student,
                Guardian,
                StudentGuardian,
                EmergencyContact,
                StudentEnrollment,
                TenantCounter,
            ):
                with self.subTest(model=model.__name__):
                    self.assertFalse(model.objects.exists())

    def test_each_mode_is_sent_only_after_its_job_commits(self) -> None:
        for mode, task in (
            ("check", import_tasks.check_student_import_task),
            ("save", import_tasks.save_student_import_task),
        ):
            with self.subTest(mode=mode):
                upload = {"file": self.file(csv_file({})), "mode": mode}
                assert_sent_on_commit(
                    self,
                    task,
                    lambda upload=upload: self.client.post(URL, upload, format="multipart"),
                    tenant_id=self.tenant.pk,
                    actor_id=self.user.pk,
                )

    def test_the_finished_job_holds_no_file(self) -> None:
        job = self.job(csv_file({}), name="Zara Khan.csv")

        self.assertNotIn(IMPORT_FILE_KEY, job.payload)
        self.assert_no_cell_text(job.payload, "Zara", "Khan")
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=job.pk, action="import")
        self.assertEqual((entry.after["mode"], entry.after["rows"]), ("check", 1))
        self.assert_no_cell_text(entry.after, "Zara", "Khan")

    def test_a_long_report_is_cut_with_true_totals(self) -> None:
        with mock.patch.object(report, "MAX_LISTED", 1):
            job = self.job(csv_file({"gender": "", "class": "None"}, child("Bilal", gender="")))

        self.assertEqual(len(job.result["errors"]), 1)
        self.assertEqual((job.result["errors_total"], job.result["failed"]), (3, 2))

    def test_day_first_dates_are_read_when_chosen(self) -> None:
        dates = {"date_of_birth": "01/06/2015", "admission_date": "05/04/2026"}

        job = self.job(csv_file(dates), date_format="dmy")

        self.assertEqual((job.result["succeeded"], job.result["errors"]), (1, []))

    def test_the_limit_counts_only_new_students(self) -> None:
        on_plan(self.tenant, students=2)
        self.save_row_student()

        # One is already here and one has a bad cell, so one place is needed.
        accepted = self.upload(csv_file({}, child("Bilal"), child("Sana", gender="girl")))
        self.assertEqual(accepted.status_code, 202, accepted.content)
        # A number that is taken and a student repeated in the file add nobody either.
        clash = child("Hamza", admission_number="GR-7")
        repeat = child("Bilal", admission_number="GR-8")
        accepted = self.upload(csv_file({}, child("Bilal"), repeat, clash))
        self.assertEqual(accepted.status_code, 202, accepted.content)
        refused = self.upload(csv_file({}, child("Bilal"), child("Sana")))
        self.assertEqual(refused.status_code, 409, refused.content)
        self.assertEqual(
            refused.json()["error"]["meta"],
            {"metric": "students", "limit": 2, "usage": 1, "adding": 2},
        )

    def test_a_repeat_upload_at_the_limit_is_accepted(self) -> None:
        on_plan(self.tenant, students=1)
        self.save_row_student()
        day_first = {"date_of_birth": "01/06/2015", "admission_date": "05/04/2026"}

        for date_format, cells in (("iso", {}), ("dmy", day_first)):
            with self.subTest(date_format=date_format):
                job = self.job(csv_file(cells), date_format=date_format)

                self.assertEqual((job.result["skipped"], job.result["succeeded"]), (1, 0))

    def test_a_file_over_the_size_limit_is_refused(self) -> None:
        with mock.patch.object(tabular, "MAX_IMPORT_FILE_BYTES", 10):
            response = self.upload(csv_file({}))

        self.assert_refused(response, status=422, text="limit")

    def test_a_job_of_the_older_import_asks_for_the_file_again(self) -> None:
        with tenant_context(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.pk,
                job_type=IMPORT_JOB,
                payload={"filename": "students.csv", IMPORT_FILE_KEY: "WmFyYQ=="},
                actor_id=self.user.pk,
            )

        import_students_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertIn("Upload the file again", job.error)
        self.assertNotIn(IMPORT_FILE_KEY, job.payload)

    def test_too_many_rows_is_refused(self) -> None:
        with mock.patch.object(rows, "MAX_IMPORT_ROWS", 1):
            response = self.upload(csv_file({}, child("Bilal")))

        self.assert_refused(response, status=422, text="at most 1 rows")

    def test_the_older_file_is_refused_with_the_missing_columns(self) -> None:
        response = self.upload(b"first_name,last_name\nZara,Khan\n")

        self.assert_refused(response, status=422, text="guardian_phone")

    def test_another_schools_session_is_refused(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            session = AcademicSessionFactory(tenant=other, is_current=True)

        response = self.upload(csv_file({}), academic_session_id=str(session.pk))

        self.assert_refused(response, status=400, text="academic_session_id")

    def test_a_new_school_uses_its_only_open_session(self) -> None:
        with tenant_context(self.tenant.id):
            self.session.is_current = False
            self.session.save(update_fields=["is_current"])
            AcademicSessionFactory(tenant=self.tenant, status=SessionStatus.CLOSED)

        job = self.job(csv_file({}))

        self.assertEqual(job.payload["academic_session_id"], str(self.session.pk))

    def test_a_school_with_two_open_sessions_and_none_current_must_choose(self) -> None:
        with tenant_context(self.tenant.id):
            self.session.is_current = False
            self.session.save(update_fields=["is_current"])
            AcademicSessionFactory(tenant=self.tenant)

        self.assert_refused(self.upload(csv_file({})), status=400, text="academic_session_id")
        chosen = self.upload(csv_file({}), academic_session_id=str(self.session.pk))
        self.assertEqual(chosen.status_code, 202, chosen.content)

    def test_a_closed_session_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            self.session.status = SessionStatus.CLOSED
            self.session.save(update_fields=["status"])

        self.assert_refused(self.upload(csv_file({})), status=422, text="cannot be modified")

    def test_module_off_is_403(self) -> None:
        with tenant_context(self.tenant.id):
            override = TenantFeatureOverride.objects.get(feature_flag__key="module.students")
            override.enabled = False
            override.save(update_fields=["enabled"])

        self.assertEqual(self.upload(csv_file({})).status_code, 403)

    def test_an_unexpected_failure_shows_and_logs_no_file_text(self) -> None:
        def fail(*args, **kwargs):
            raise ValueError("Zara Khan")

        with (
            mock.patch.object(import_tasks, "plan_file", side_effect=fail),
            self.assertLogs(import_tasks.logger, "ERROR") as logged,
        ):
            job = self.job(csv_file({}))

        self.assertEqual((job.status, job.error), (JobStatus.FAILED, import_tasks.CHECK_FAILED))
        (line,) = logged.output
        self.assertIn(str(job.pk), line)
        self.assertIn("RuntimeError: ValueError", line)
        self.assertNotIn("Zara Khan", line.replace('raise ValueError("Zara Khan")', ""))

    def test_reports_hold_no_names(self) -> None:
        self.save_row_student()

        job = self.job(csv_file({}, child("Bilal", section="Purple"), child("Sana")))

        self.assertEqual((job.result["skipped"], job.result["failed"]), (1, 1))
        self.assert_no_cell_text(job.result, "Zara", "Bilal", "Sana", "Khan", "Purple", "1234567")


class ImportPermissionTests(StudentImportTestCase):
    def test_teacher_is_403(self) -> None:
        grant_default_role(self.user, "teacher")

        self.assertEqual(self.upload(csv_file({})).status_code, 403)
