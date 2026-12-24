"""`POST /library-exports/{job_id}:download`: only the requester gets a generated file."""

from __future__ import annotations

from apps.library.exports.jobs import CATALOGUE_EXPORT_JOB, LABELS_JOB
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    FileFactory,
    UserFactory,
    authenticate,
    disable_feature,
    grant,
)
from apps.library.uploads import LIBRARY_EXPORT
from core.audit.models import AuditLog
from core.jobs.models import JobStatus
from core.jobs.tests.factories import BackgroundJobFactory
from core.tenancy.context import tenant_context

KEYS = ("library.book.view", "library.book.export")


class LibraryExportDownloadTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)
        with tenant_context(self.tenant.id):
            self.file = FileFactory(tenant=self.tenant, purpose=LIBRARY_EXPORT.key)
        self.job = self.make_job()

    def make_job(self, **fields):
        fields = {
            "job_type": CATALOGUE_EXPORT_JOB,
            "status": JobStatus.SUCCEEDED,
            "created_by": self.user.pk,
            "result": {"result_file_id": str(self.file.pk)},
            **fields,
        }
        with tenant_context(self.tenant.id):
            return BackgroundJobFactory(tenant=self.tenant, **fields)

    def download(self, job):
        return self.client.post(f"/api/v1/library-exports/{job.pk}:download")

    def sign_in(self, *keys: str) -> None:
        user = UserFactory(tenant=self.tenant)
        grant(user, *keys)
        authenticate(self.client, user)

    def test_requester_gets_a_link_for_either_kind_of_file(self) -> None:
        for job in (self.job, self.make_job(job_type=LABELS_JOB)):
            with self.subTest(job_type=job.job_type):
                response = self.download(job)

                self.assertEqual(response.status_code, 200, response.content)
                self.assertIn(self.file.storage_key, response.json()["data"]["download_url"])
                self.assertEqual(response["Cache-Control"], "no-store")
                with tenant_context(self.tenant.id):
                    audit = AuditLog.objects.get(resource_id=job.pk)
                self.assertEqual(audit.action, "export_download")

    def test_another_exporter_of_the_school_gets_404(self) -> None:
        self.sign_in(*KEYS)

        self.assertEqual(self.download(self.job).status_code, 404)

    def test_generic_files_neither_list_nor_sign_it(self) -> None:
        self.allow("platform.file.view")
        with tenant_context(self.tenant.id):
            ungated = FileFactory(tenant=self.tenant)

        listed = {row["id"] for row in self.client.get("/api/v1/files").json()["data"]}
        signed = self.client.post(f"/api/v1/files/{self.file.pk}:download")

        self.assertIn(str(ungated.pk), listed)
        self.assertNotIn(str(self.file.pk), listed)
        self.assertEqual(signed.status_code, 404)

    def test_unfinished_and_other_jobs(self) -> None:
        running = self.make_job(status=JobStatus.RUNNING, result=None)
        other = self.make_job(job_type="import.library")

        self.assertEqual(self.download(running).status_code, 409)
        self.assertEqual(self.download(other).status_code, 404)

    def test_download_needs_the_export_key(self) -> None:
        self.sign_in("library.book.view", "library.book.import")

        self.assertEqual(self.download(self.job).status_code, 403)

    def test_module_off(self) -> None:
        disable_feature(self.tenant, "module.library")

        response = self.download(self.job)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")
