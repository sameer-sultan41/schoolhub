"""Reading a report, and exporting one the way a worker does."""

from __future__ import annotations

import uuid
from unittest import mock

from apps.certificates_documents.models import DocumentStatus, IssuedCertificate
from apps.certificates_documents.tasks import export_certificate_report_task
from apps.certificates_documents.tests.factories import IssuedCertificateFactory
from core.exports import tabular
from core.jobs.models import BackgroundJob, JobStatus
from core.tenancy.context import tenant_context

REPORTS = "/api/v1/certificate-reports"


class ReportMixin:
    """For this module's test cases; ``client`` is `self.client` unless a test gives another."""

    def read(self, report: str, *, client=None, **query):
        return (client or self.client).get(f"{REPORTS}/{report}", query)

    def rows(self, report: str, *, client=None, **query) -> list[dict]:
        response = self.read(report, client=client, **query)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["meta"]["row_count"], len(response.json()["data"]))
        return response.json()["data"]

    def post_export(self, report: str, *, client=None, **body):
        """Post an export. The job is sent on commit, so it waits for `run_export`."""
        with self.captureOnCommitCallbacks():
            return (client or self.client).post(f"{REPORTS}/{report}:export", body, format="json")

    def queue_export(self, report: str, *, client=None, **body) -> BackgroundJob:
        response = self.post_export(report, client=client, **body)
        self.assertEqual(response.status_code, 202, response.content)
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def run_export(self, job: BackgroundJob, *, user=None) -> list[dict] | None:
        """Run the job; return the rows given to its file, or None if it never got that far."""
        with mock.patch.object(tabular, "render", side_effect=tabular.render) as render:
            export_certificate_report_task.delay(
                tenant_id=str(self.tenant.pk),
                job_id=str(job.pk),
                actor_id=str((user or self.user).pk),
            )
        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        return render.call_args.args[0] if render.called else None

    def assert_failed(self, job: BackgroundJob, message: str) -> None:
        self.assertEqual((job.status, job.error), (JobStatus.FAILED, message))
        self.assertFalse(job.result)

    def registered(self, *, student=None, **values) -> IssuedCertificate:
        """A registry row written directly, so its times and people are the test's own."""
        student = student or self.student
        document = self.document(
            student=student,
            academic_session=self.session,
            status=DocumentStatus.ISSUED,
            merge_data={"student.full_name": "MERGE-MARKER"},
        )
        with tenant_context(self.tenant.id):
            return IssuedCertificateFactory(
                tenant=self.tenant,
                generated_document=document,
                student=student,
                academic_session=self.session,
                **{"created_by": uuid.uuid4(), **values},
            )
