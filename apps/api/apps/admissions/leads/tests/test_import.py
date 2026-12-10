"""`POST /leads:import` — 202 + a job, one row at a time (module doc §6, §16).

CELERY_TASK_ALWAYS_EAGER runs the task when the request's commit callbacks run, so by
the time `run_on_commit` returns the job has reached its terminal state.
"""

from __future__ import annotations

import io

from rest_framework import status

from apps.admissions.models import Lead, LeadStage
from apps.admissions.tests.base import AdmissionsAPITestCase
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.base import assert_sent_on_commit, run_on_commit
from core.tenancy.context import tenant_context

URL = "/api/v1/leads:import"
HEADER = "guardian_name,phone,student_name,email,student_dob,notes\n"


class LeadImportTests(AdmissionsAPITestCase):
    def upload(self, content: str, filename: str = "leads.csv"):
        file = io.BytesIO(content.encode())
        file.name = filename
        return run_on_commit(
            self, lambda: self.client.post(URL, {"file": file}, format="multipart")
        )

    def result(self, content: str) -> dict:
        response = self.upload(content)
        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual(job.job_type, "import.leads")
        return job.result

    def test_import_needs_the_lead_create_key(self) -> None:
        self.allow("admissions.lead.view")
        self.assertEqual(self.upload(HEADER).status_code, status.HTTP_403_FORBIDDEN)

    def test_the_import_is_sent_only_after_its_job_commits(self) -> None:
        from apps.admissions.tasks import import_leads_task

        self.allow("admissions.lead.create")
        file = io.BytesIO(HEADER.encode())
        file.name = "leads.csv"

        assert_sent_on_commit(
            self,
            import_leads_task,
            lambda: self.client.post(URL, {"file": file}, format="multipart"),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def test_national_and_international_forms_of_a_phone_dedupe_as_one(self) -> None:
        self.allow("admissions.lead.create")
        csv_content = (
            HEADER
            + "Sara Khan,0300 1234567,Ali,,,\n"
            + "Omar Ali,923001234567,Bilal,,,\n"
            + "Hina Raza,+92 300 1234567,Zara,,,\n"
        )

        result = self.result(csv_content)

        self.assertEqual((result["total"], result["succeeded"], result["failed"]), (3, 1, 2))
        self.assertEqual(
            [(e["row"], e["field"]) for e in result["errors"]], [("3", "phone"), ("4", "phone")]
        )
        with tenant_context(self.tenant.id):
            self.assertEqual(list(Lead.objects.values_list("phone", flat=True)), ["+923001234567"])

    def test_a_phone_with_no_digits_is_a_row_error(self) -> None:
        self.allow("admissions.lead.create")

        result = self.result(HEADER + "Sara Khan,( - ),Ali,,,\nOmar Ali,( . ),Bilal,,,\n")

        self.assertEqual((result["succeeded"], result["failed"]), (0, 2))
        self.assertEqual({e["field"] for e in result["errors"]}, {"phone"})

    def test_import_rows_dedupe_on_phone_and_report_errors_per_row(self) -> None:
        self.allow("admissions.lead.create")
        self.make_lead(phone="+923000000001")
        csv_content = (
            HEADER
            + "Sara Khan,+923000000001,Ali,,,\n"  # row 2: an existing lead's phone
            + "Hina Raza,+92 300 000 0002,Zara,hina@example.com,2019-05-06,Prefers mornings\n"
            + "Omar Ali,+923000000002,Bilal,,,\n"  # row 4: row 3's phone, spaced differently
            + "Nadia Shah,+923000000003,,,,\n"  # row 5: no student name
            + "Adam Mir,+923000000004,Sana,not-an-email,,\n"  # row 6
            + "Maria Noor,+923000000005,Umar,,05/06/2019,\n"  # row 7
        )

        result = self.result(csv_content)

        self.assertEqual((result["total"], result["succeeded"], result["failed"]), (6, 1, 5))
        self.assertEqual(
            [(e["row"], e["field"]) for e in result["errors"]],
            [
                ("2", "phone"),
                ("4", "phone"),
                ("5", "student_name"),
                ("6", "email"),
                ("7", "student_dob"),
            ],
        )
        with tenant_context(self.tenant.id):
            imported = Lead.objects.get(phone="+923000000002")
        self.assertEqual(imported.guardian_name, "Hina Raza")
        self.assertEqual(imported.email, "hina@example.com")
        self.assertEqual(imported.stage, LeadStage.NEW)
        self.assertIsNone(imported.enquiry_id)
        self.assertEqual(imported.notes, "Prefers mornings")
        self.assertEqual(imported.created_by, self.user.pk)

    def test_a_file_missing_a_required_column_fails_the_job(self) -> None:
        self.allow("admissions.lead.create")

        response = self.upload("guardian_name,student_name\nSara,Ali\n")

        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertIn("phone", job.error)

    def test_an_oversized_file_is_refused_before_a_job_exists(self) -> None:
        self.allow("admissions.lead.create")

        response = self.upload(HEADER + "a" * (6 * 1024 * 1024))

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
