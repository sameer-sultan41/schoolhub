from __future__ import annotations

import csv
import io
from typing import Any
from unittest import mock

from apps.reporting_analytics.tasks import export_report_task
from apps.reporting_analytics.tests.base import BASE, ReportingTestCase
from apps.school_organization.tests.factories import grant
from core.audit.models import AuditLog
from core.files.storage import NullPresigner
from core.jobs.models import BackgroundJob
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import User, UserRole
from core.reports.tests.support import SOURCE_EXPORT_KEY
from core.tenancy.context import tenant_context

EXPORT = "reports.report.export"


class ExportTestCase(ReportingTestCase):
    """The user may export, and files go to a mock store. A queued job waits for `run_job`."""

    def setUp(self) -> None:
        super().setUp()
        grant(self.user, EXPORT, SOURCE_EXPORT_KEY)
        self.presigner = mock.Mock(spec=NullPresigner)
        self.presigner.presign_download.return_value = "https://files.test/report"
        patcher = mock.patch("core.files.services.get_presigner", return_value=self.presigner)
        patcher.start()
        self.addCleanup(patcher.stop)

    def request_export(self, client=None, *, key: str = "library.fake", headers=None, **body: Any):
        body = {"format": "csv", **body}
        return (client or self.client).post(
            f"{BASE}/{key}:export", body, format="json", headers=headers
        )

    def queued(self, client=None, **body: Any) -> BackgroundJob:
        response = self.request_export(client, **body)
        self.assertEqual(response.status_code, 202, response.content)
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def run_job(self, job: BackgroundJob) -> BackgroundJob:
        export_report_task(
            tenant_id=str(job.tenant_id), job_id=str(job.pk), actor_id=str(job.created_by)
        )
        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        return job

    def exported(self, **body: Any) -> BackgroundJob:
        job = self.run_job(self.queued(**body))
        self.assertEqual(job.status, "succeeded", job.error)
        return job

    def written(self) -> bytes:
        """The bytes of the last file stored."""
        data: bytes = self.presigner.put.call_args.kwargs["data"]
        return data

    def written_rows(self) -> list[list[str]]:
        """The last CSV file, headers first."""
        return list(csv.reader(io.StringIO(self.written().decode())))

    def download(self, job: BackgroundJob, client=None):
        return (client or self.client).post(f"/api/v1/report-exports/{job.pk}:download")

    def revoke_all_keys(self, user: User) -> None:
        UserRole.objects.filter(user=user).delete()
        evict_rbac_caches([user.pk])

    def audited(self, action: str, job: BackgroundJob) -> AuditLog:
        return AuditLog.objects.get(action=action, resource_id=job.pk)

    def assert_no_file(self, job: BackgroundJob, error: str) -> None:
        self.assertEqual((job.status, job.error), ("failed", error))
        self.presigner.put.assert_not_called()
