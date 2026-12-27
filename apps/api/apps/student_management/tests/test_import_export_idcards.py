"""Tests for the student-imports/-exports/id-cards:generate background jobs.

CELERY_TASK_ALWAYS_EAGER (config/settings/test.py) runs the task synchronously
when the request's transaction commits, which `self.post` triggers — by the time
the HTTP response comes back, the job has already reached its terminal state, so
these tests just refresh the job row from the database rather than polling.
"""

from __future__ import annotations

import csv
import datetime
import io
from unittest.mock import patch

import openpyxl
from django.db import connection
from django.test import TransactionTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.student_management import services
from apps.student_management.models import Gender, Student, StudentStatus
from apps.student_management.tasks import (
    export_students_task,
    generate_id_cards_task,
    import_students_task,
)
from apps.student_management.tests.factories import StudentFactory, enable_feature
from core.files.models import File
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import IMPORT_FILE_KEY
from core.jobs.tests.base import assert_sent_on_commit, run_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_atomic, tenant_context


class StudentManagementJobsAPITestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        enable_feature(self.tenant, "module.students")
        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant, code="MAIN")

    def allow(self, *keys: str) -> None:
        grant(self.user, *keys)

    def post(self, path: str, data: dict | None = None, **extra):
        return run_on_commit(self, lambda: self.client.post(path, data, **extra))


class StudentImportTests(StudentManagementJobsAPITestCase):
    HEADER = "first_name,last_name,date_of_birth,gender,campus_code,admission_date\n"

    def _upload(self, content: str | bytes, filename: str = "students.csv"):
        upload = io.BytesIO(content.encode() if isinstance(content, str) else content)
        upload.name = filename
        return self.post("/api/v1/student-imports", {"file": upload}, format="multipart")

    def _job(self, content: str | bytes, filename: str = "students.csv") -> BackgroundJob:
        response = self._upload(content, filename)
        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def _result(self, content: str | bytes, filename: str = "students.csv") -> dict:
        job = self._job(content, filename)
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        return job.result

    def test_the_import_is_sent_only_after_its_job_commits(self) -> None:
        self.allow("students.student.import")
        upload = io.BytesIO(self.HEADER.encode())
        upload.name = "students.csv"

        assert_sent_on_commit(
            self,
            import_students_task,
            lambda: self.client.post(
                "/api/v1/student-imports", {"file": upload}, format="multipart"
            ),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def test_imports_a_valid_row(self) -> None:
        self.allow("students.student.import")
        csv_content = (
            "first_name,last_name,date_of_birth,gender,campus_code,admission_date\n"
            "Amina,Khan,2015-06-01,female,MAIN,2026-04-01\n"
        )

        response = self._upload(csv_content)

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        job_id = response.json()["data"]["job_id"]
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job_id)
        self.assertEqual(job.status, JobStatus.SUCCEEDED)
        self.assertEqual(job.result["succeeded"], 1)
        self.assertEqual(job.result["failed"], 0)
        self.assertNotIn(IMPORT_FILE_KEY, job.payload)

    def test_records_a_row_level_error_for_an_unknown_campus(self) -> None:
        self.allow("students.student.import")
        csv_content = (
            "first_name,last_name,date_of_birth,gender,campus_code,admission_date\n"
            "Amina,Khan,2015-06-01,female,NOPE,2026-04-01\n"
        )

        response = self._upload(csv_content)

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        job_id = response.json()["data"]["job_id"]
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job_id)
        self.assertEqual(job.status, JobStatus.SUCCEEDED)
        self.assertEqual(job.result["failed"], 1)
        self.assertEqual(job.result["errors"][0]["field"], "campus_code")

    def test_records_a_row_level_error_for_a_missing_required_field(self) -> None:
        self.allow("students.student.import")
        csv_content = (
            "first_name,last_name,date_of_birth,gender,campus_code,admission_date\n"
            "Amina,,2015-06-01,female,MAIN,2026-04-01\n"
        )

        response = self._upload(csv_content)

        job_id = response.json()["data"]["job_id"]
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job_id)
        self.assertEqual(job.result["failed"], 1)
        self.assertEqual(job.result["errors"][0]["field"], "last_name")

    def test_a_second_row_still_imports_after_the_first_fails(self) -> None:
        self.allow("students.student.import")
        csv_content = (
            "first_name,last_name,date_of_birth,gender,campus_code,admission_date\n"
            "Amina,,2015-06-01,female,MAIN,2026-04-01\n"
            "Bilal,Rahman,2014-01-15,male,MAIN,2026-04-01\n"
        )

        response = self._upload(csv_content)

        job_id = response.json()["data"]["job_id"]
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job_id)
        self.assertEqual(job.result["succeeded"], 1)
        self.assertEqual(job.result["failed"], 1)

    def test_rejects_an_oversized_file(self) -> None:
        self.allow("students.student.import")
        huge_content = "a" * (6 * 1024 * 1024)

        response = self._upload(huge_content)

        self.assertEqual(
            response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, response.json()
        )

    def test_requires_the_import_permission(self) -> None:
        response = self._upload("first_name,last_name\n")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_rejects_a_gender_outside_the_choices(self) -> None:
        self.allow("students.student.import")
        result = self._result(self.HEADER + "Amina,Khan,2015-06-01,f,MAIN,2026-04-01\n")
        self.assertEqual(result["errors"][0]["field"], "gender")
        with tenant_context(self.tenant.id):
            self.assertFalse(Student.objects.filter(first_name="Amina").exists())

    def test_accepts_gender_case_insensitively_and_stores_it_lowercase(self) -> None:
        self.allow("students.student.import")
        self._result(self.HEADER + "Amina,Khan,2015-06-01,Female,MAIN,2026-04-01\n")
        with tenant_context(self.tenant.id):
            self.assertEqual(Student.objects.get(first_name="Amina").gender, Gender.FEMALE)

    def test_a_bad_admission_date_is_reported_against_admission_date(self) -> None:
        self.allow("students.student.import")
        result = self._result(self.HEADER + "Amina,Khan,2015-06-01,female,MAIN,01/04/2026\n")
        self.assertEqual(result["errors"][0]["field"], "admission_date")

    def test_an_over_length_value_fails_only_its_row(self) -> None:
        self.allow("students.student.import")
        result = self._result(
            self.HEADER
            + f"{'A' * 101},Khan,2015-06-01,female,MAIN,2026-04-01\n"
            + "Bilal,Rahman,2014-01-15,male,MAIN,2026-04-01\n"
        )
        self.assertEqual((result["succeeded"], result["errors"][0]["field"]), (1, "first_name"))

    def test_a_soft_deleted_campus_code_is_not_matched(self) -> None:
        self.allow("students.student.import")
        with tenant_context(self.tenant.id):
            CampusFactory(tenant=self.tenant, code="OLD", deleted_at=timezone.now())
        result = self._result(self.HEADER + "Amina,Khan,2015-06-01,female,OLD,2026-04-01\n")
        self.assertEqual(result["errors"][0]["field"], "campus_code")

    def test_progress_is_written_in_steps_not_per_row_and_ends_at_100(self) -> None:
        from core.jobs import services as job_services

        self.allow("students.student.import")
        rows = "".join(f"Kid{i},Khan,2015-06-01,female,MAIN,2026-04-01\n" for i in range(40))

        with patch.object(
            job_services, "update_progress", wraps=job_services.update_progress
        ) as spy:
            result = self._result(self.HEADER + rows)

        self.assertEqual(result["succeeded"], 40)
        self.assertLess(spy.call_count, 40)
        self.assertEqual(spy.call_args.kwargs["progress"], 100)

    def test_row_numbers_match_the_file_after_a_blank_line(self) -> None:
        self.allow("students.student.import")
        result = self._result(
            self.HEADER
            + "Amina,Khan,2015-06-01,female,MAIN,2026-04-01\n\n"
            + "Bilal,,2014-01-15,male,MAIN,2026-04-01\n"
        )
        self.assertEqual(result["errors"][0]["row"], "4")

    def test_a_misspelled_header_fails_the_job_with_one_readable_error(self) -> None:
        self.allow("students.student.import")
        job = self._job(
            self.HEADER.replace("first_name", "First Name")
            + "Amina,Khan,2015-06-01,female,MAIN,2026-04-01\n"
        )
        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertIn("first_name", job.error)

    def test_imports_an_xlsx_with_real_date_cells(self) -> None:
        self.allow("students.student.import")
        workbook = openpyxl.Workbook()
        workbook.active.append(self.HEADER.strip().split(","))
        born, admitted = datetime.date(2015, 6, 1), datetime.date(2026, 4, 1)
        workbook.active.append(["Amina", "Khan", born, "female", "MAIN", admitted])
        buffer = io.BytesIO()
        workbook.save(buffer)
        result = self._result(buffer.getvalue(), filename="students.xlsx")
        self.assertEqual((result["succeeded"], result["failed"]), (1, 0), result["errors"])


class StudentExportTests(StudentManagementJobsAPITestCase):
    def test_the_export_is_sent_only_after_its_job_commits(self) -> None:
        self.allow("students.student.export")

        assert_sent_on_commit(
            self,
            export_students_task,
            lambda: self.client.post("/api/v1/student-exports"),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def test_exports_students_to_a_ready_file(self) -> None:
        self.allow("students.student.export")
        with tenant_context(self.tenant.id):
            StudentFactory(tenant=self.tenant, campus=self.campus)

        response = self.post("/api/v1/student-exports")

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        job_id = response.json()["data"]["job_id"]
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job_id)
            self.assertEqual(job.status, JobStatus.SUCCEEDED)
            file = File.objects.get(pk=job.result["result_file_id"])
        self.assertEqual(file.status, "ready")
        self.assertEqual(file.purpose, "student.export")

    def test_requires_the_export_permission(self) -> None:
        response = self.post("/api/v1/student-exports")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_csv_rows_are_ordered_by_last_then_first_name_and_carry_every_column(self) -> None:
        """Pins `build_student_export_csv`'s switch from `list(...)` to
        `.iterator()` (streaming rows from the DB cursor instead of materializing
        the whole queryset) — asserts every column's real value, and that a
        soft-deleted row never appears. Mirrors staff_management's identical test."""
        with tenant_context(self.tenant.id):
            east_campus = CampusFactory(tenant=self.tenant, code="EAST")
            StudentFactory(
                tenant=self.tenant,
                campus=self.campus,
                admission_number="EXP-0001",
                first_name="Zara",
                last_name="Ahmed",
                date_of_birth=datetime.date(2015, 6, 1),
                gender=Gender.FEMALE,
                status=StudentStatus.ACTIVE,
                admission_date=datetime.date(2026, 4, 1),
            )
            StudentFactory(
                tenant=self.tenant,
                campus=east_campus,
                admission_number="EXP-0002",
                first_name="Ayesha",
                last_name="Khan",
                date_of_birth=datetime.date(2014, 1, 15),
                gender=Gender.FEMALE,
                status=StudentStatus.SUSPENDED,
                admission_date=datetime.date(2026, 4, 5),
            )
            withdrawn = StudentFactory(
                tenant=self.tenant,
                campus=self.campus,
                admission_number="EXP-9999",
                first_name="Departed",
                last_name="Zzz",
            )
            Student.objects.filter(pk=withdrawn.pk).update(deleted_at=timezone.now())

        csv_bytes = services.build_student_export_csv(tenant_id=self.tenant.id)

        rows = list(csv.reader(io.StringIO(csv_bytes.decode("utf-8"))))
        self.assertEqual(
            rows[0],
            [
                "admission_number",
                "first_name",
                "last_name",
                "date_of_birth",
                "gender",
                "campus_code",
                "status",
                "admission_date",
            ],
        )
        # "Ahmed" sorts before "Khan" — proves ordering survived the switch to a
        # streamed cursor, not just that both rows are present somewhere.
        self.assertEqual(
            rows[1],
            ["EXP-0001", "Zara", "Ahmed", "2015-06-01", "female", "MAIN", "active", "2026-04-01"],
        )
        self.assertEqual(
            rows[2],
            [
                "EXP-0002",
                "Ayesha",
                "Khan",
                "2014-01-15",
                "female",
                "EAST",
                "suspended",
                "2026-04-05",
            ],
        )
        # The soft-deleted row must never appear — proves `.alive()` survived the switch.
        self.assertEqual(len(rows), 3)

    def test_query_count_does_not_grow_with_row_count(self) -> None:
        """Guards `select_related("campus")`: drop it and each row's campus
        becomes its own query, so the count grows with the row count instead of
        staying fixed. Compares two runs rather than asserting a literal number,
        so it isn't brittle against `tenant_atomic`'s own query count."""
        with tenant_context(self.tenant.id):
            for i in range(2):
                StudentFactory(tenant=self.tenant, campus=self.campus, admission_number=f"EXP-Q{i}")
        with CaptureQueriesContext(connection) as small:
            services.build_student_export_csv(tenant_id=self.tenant.id)

        with tenant_context(self.tenant.id):
            for i in range(2, 7):
                StudentFactory(tenant=self.tenant, campus=self.campus, admission_number=f"EXP-Q{i}")
        with CaptureQueriesContext(connection) as larger:
            services.build_student_export_csv(tenant_id=self.tenant.id)

        self.assertEqual(len(small.captured_queries), len(larger.captured_queries))

    def test_a_formula_shaped_name_is_neutralised(self) -> None:
        with tenant_context(self.tenant.id):
            StudentFactory(
                tenant=self.tenant, campus=self.campus, first_name='=HYPERLINK("http://x")'
            )

        csv_bytes = services.build_student_export_csv(tenant_id=self.tenant.id)

        rows = list(csv.reader(io.StringIO(csv_bytes.decode("utf-8"))))
        self.assertEqual(rows[1][1], '\'=HYPERLINK("http://x")')


class StudentExportStandaloneTests(TransactionTestCase):
    """`build_student_export_csv`'s cursor loop must run *inside* `tenant_atomic`
    (see that function's own comment) — mirrors
    staff_management's `StaffExportStandaloneTests`, whose docstring explains why
    an `APITestCase` (like `StudentExportTests` above) can't catch this
    regression class: its own outer transaction keeps the tenant GUC visible even
    if the code under test never opened its own."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant, code="MAIN")
            StudentFactory(tenant=self.tenant, campus=self.campus, admission_number="EXP-0001")

    def test_exported_rows_are_visible_from_their_own_standalone_transaction(self) -> None:
        csv_bytes = services.build_student_export_csv(tenant_id=self.tenant.id)

        rows = list(csv.reader(io.StringIO(csv_bytes.decode("utf-8"))))
        self.assertEqual(len(rows), 2)  # header + the one student row


class IdCardGenerateTests(StudentManagementJobsAPITestCase):
    def test_the_generation_is_sent_only_after_its_job_commits(self) -> None:
        self.allow("students.id-card.generate")
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)

        assert_sent_on_commit(
            self,
            generate_id_cards_task,
            lambda: self.client.post(
                "/api/v1/id-cards:generate", {"student_ids": [str(student.pk)]}, format="json"
            ),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def test_generates_a_merged_pdf_for_the_selected_students(self) -> None:
        self.allow("students.id-card.generate")
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)

        response = self.post(
            "/api/v1/id-cards:generate", {"student_ids": [str(student.pk)]}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        job_id = response.json()["data"]["job_id"]
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job_id)
            self.assertEqual(job.status, JobStatus.SUCCEEDED)
            file = File.objects.get(pk=job.result["result_file_id"])
        self.assertEqual(file.mime_type, "application/pdf")
        self.assertEqual(job.result["count"], 1)

    def test_reports_only_the_actually_rendered_count(self) -> None:
        self.allow("students.id-card.generate")
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)
        missing_id = "00000000-0000-0000-0000-000000000000"

        response = self.post(
            "/api/v1/id-cards:generate",
            {"student_ids": [str(student.pk), missing_id]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        job_id = response.json()["data"]["job_id"]
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job_id)
        self.assertEqual(job.status, JobStatus.SUCCEEDED)
        # Two ids were requested, but only one resolves to a real student — the
        # reported count must reflect what was actually rendered, not the input size.
        self.assertEqual(job.result["count"], 1)

    def test_a_student_outside_the_generate_keys_scope_is_dropped(self) -> None:
        """The ids are read under the generate key's record scope, not tenant-wide: a
        campus-A holder naming a campus-B student gets no card for them, exactly as
        for an unknown id."""
        with tenant_context(self.tenant.id):
            campus_b = CampusFactory(tenant=self.tenant)
            own = StudentFactory(tenant=self.tenant, campus=self.campus)
            foreign = StudentFactory(tenant=self.tenant, campus=campus_b)
        grant(
            self.user,
            "students.id-card.generate",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )

        response = self.post(
            "/api/v1/id-cards:generate",
            {"student_ids": [str(own.pk), str(foreign.pk)]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
        self.assertEqual(job.payload["student_ids"], [str(own.pk)])
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual(job.result["count"], 1)

    def test_requires_at_least_one_student_id(self) -> None:
        self.allow("students.id-card.generate")

        response = self.post("/api/v1/id-cards:generate", {"student_ids": []}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_requires_the_generate_permission(self) -> None:
        response = self.post("/api/v1/id-cards:generate", {"student_ids": []}, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_a_name_containing_markup_does_not_rewrite_the_card(self) -> None:
        """The renderer f-string'd names straight into its template.

        A pupil recorded as `O'Brien & Sons` produced a card with a broken
        heading, and one whose surname contained a tag rewrote the layout —
        which on an ID card is a document that no longer says what it claims.
        Escaping is now `core.documents.html`'s, which has no way to opt out.
        """
        self.allow("students.id-card.generate")
        with tenant_context(self.tenant.id):
            student = StudentFactory(
                tenant=self.tenant,
                campus=self.campus,
                first_name="Ayesha",
                last_name="<b>O'Brien</b> & Sons",
            )

        # The HTML is captured rather than the PDF inspected: WeasyPrint renders
        # broken markup happily, so a PDF that came back is not evidence the
        # name was escaped. What the renderer was *handed* is.
        with patch("core.documents.render_pdf", return_value=b"%PDF-stub") as render:
            _, count = services.render_id_cards_pdf(
                student_ids=[student.pk], tenant_id=self.tenant.pk
            )

        self.assertEqual(count, 1)
        document = render.call_args.args[0]
        self.assertNotIn("<b>O", document)
        self.assertIn("&lt;b&gt;O&#x27;Brien&lt;/b&gt; &amp; Sons", document)
