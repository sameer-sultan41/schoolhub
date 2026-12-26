"""`/student-exports/{job_id}:download` and `/id-card-batches/{job_id}:download` (§16)."""

from __future__ import annotations

from apps.student_management.tests.factories import StudentFactory
from apps.student_management.tests.test_import_export_idcards import (
    StudentManagementJobsAPITestCase,
)
from core.jobs.tests.downloads import JobFileDownloadTests
from core.tenancy.context import tenant_context


class StudentExportDownloadTests(JobFileDownloadTests, StudentManagementJobsAPITestCase):
    path = "student-exports"
    job_type = "export.students"
    purpose = "student.export"
    keys = ("students.student.export",)
    features = ("module.students",)

    def test_an_export_just_made_downloads(self) -> None:
        self.allow(*self.keys)

        accepted = self.post("/api/v1/student-exports")
        job_id = accepted.json()["data"]["job_id"]

        response = self.client.post(f"/api/v1/student-exports/{job_id}:download")
        self.assertEqual(response.status_code, 200, response.content)


class IdCardBatchDownloadTests(JobFileDownloadTests, StudentManagementJobsAPITestCase):
    path = "id-card-batches"
    job_type = "id-cards.generate"
    purpose = "student.id-card-batch"
    keys = ("students.id-card.generate",)
    features = ("module.students",)

    def test_a_batch_just_made_downloads(self) -> None:
        self.allow(*self.keys)
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)

        accepted = self.post(
            "/api/v1/id-cards:generate", {"student_ids": [str(student.pk)]}, format="json"
        )
        job_id = accepted.json()["data"]["job_id"]

        response = self.client.post(f"/api/v1/id-card-batches/{job_id}:download")
        self.assertEqual(response.status_code, 200, response.content)
