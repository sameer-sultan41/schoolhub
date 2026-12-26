"""Checks every `JobFileDownloadViewSet` route passes, mixed into each module's test case."""

from __future__ import annotations

from apps.school_organization.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.timetable.tests.factories import disable_feature, enable_feature
from core.audit.models import AuditLog
from core.files.tests.factories import FileFactory
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.factories import BackgroundJobFactory
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class JobFileDownloadTests:
    """Set the five below; `job_payload` too when the route reads the payload."""

    path: str
    job_type: str
    purpose: str
    keys: tuple[str, ...]
    features: tuple[str, ...]

    def job_payload(self) -> dict:
        return {}

    def finished_job(self, *, tenant=None, **fields) -> BackgroundJob:
        tenant = tenant or self.tenant
        file_purpose = fields.pop("file_purpose", self.purpose)
        with tenant_context(tenant.id):
            file = FileFactory(tenant=tenant, purpose=file_purpose)
            values = {
                "job_type": self.job_type,
                "status": JobStatus.SUCCEEDED,
                "created_by": self.user.pk,
                "payload": self.job_payload(),
                "result": {"result_file_id": str(file.pk)},
                **fields,
            }
            return BackgroundJobFactory(tenant=tenant, **values)

    def download(self, job: BackgroundJob):
        return self.client.post(f"/api/v1/{self.path}/{job.pk}:download")

    def sign_in_with(self, *keys: str, scope: str = RecordScope.ALL):
        """A second user of the school holding exactly `keys`."""
        user = UserFactory(tenant=self.tenant)
        if keys:
            grant(user, *keys, scope=scope)
        authenticate(self.client, user)
        return user

    def test_the_requester_gets_a_link_and_it_is_audited(self) -> None:
        user = self.sign_in_with(*self.keys)
        job = self.finished_job(created_by=user.pk)

        response = self.download(job)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["data"]["download_url"])
        self.assertEqual(response["Cache-Control"], "no-store")
        with tenant_context(self.tenant.id):
            audit = AuditLog.objects.get(resource_id=job.pk, action="export_download")
        self.assertEqual(audit.after, {"file_id": job.result["result_file_id"]})

    def test_another_holder_of_the_key_gets_404(self) -> None:
        job = self.finished_job()
        self.sign_in_with(*self.keys)

        self.assertEqual(self.download(job).status_code, 404)

    def test_without_the_key_403(self) -> None:
        user = self.sign_in_with("platform.file.view", "platform.job.view")

        self.assertEqual(self.download(self.finished_job(created_by=user.pk)).status_code, 403)

    def test_another_schools_job_is_404(self) -> None:
        user = self.sign_in_with(*self.keys)
        job = self.finished_job(tenant=TenantFactory(), created_by=user.pk)

        self.assertEqual(self.download(job).status_code, 404)

    def test_only_this_routes_finished_file_is_signed(self) -> None:
        user = self.sign_in_with(*self.keys)
        cases = {
            "another job type": (404, {"job_type": "import.other"}),
            "still running": (409, {"status": JobStatus.RUNNING, "result": None}),
            "a file of another kind": (404, {"file_purpose": "fees.report-export"}),
        }
        for name, (expected, fields) in cases.items():
            with self.subTest(name):
                job = self.finished_job(created_by=user.pk, **fields)

                self.assertEqual(self.download(job).status_code, expected)

    def test_the_generic_files_route_never_serves_it(self) -> None:
        user = self.sign_in_with(*self.keys, "platform.file.view")
        file_id = self.finished_job(created_by=user.pk).result["result_file_id"]
        with tenant_context(self.tenant.id):
            open_file = FileFactory(tenant=self.tenant)

        listed = {row["id"] for row in self.client.get("/api/v1/files").json()["data"]}

        self.assertIn(str(open_file.pk), listed)
        self.assertNotIn(file_id, listed)
        self.assertEqual(self.client.get(f"/api/v1/files/{file_id}").status_code, 404)
        self.assertEqual(self.client.post(f"/api/v1/files/{file_id}:download").status_code, 404)

    def test_each_module_flag_is_required(self) -> None:
        user = self.sign_in_with(*self.keys)
        job = self.finished_job(created_by=user.pk)
        self.assertEqual(self.download(job).status_code, 200)
        for feature in self.features:
            with self.subTest(feature):
                disable_feature(self.tenant, feature)

                response = self.download(job)

                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")
                enable_feature(self.tenant, feature)


class ReportFileDownloadTests(JobFileDownloadTests):
    """A report's job, queued by a read over the inline ceiling or by an export."""

    export_key: str

    def test_a_scoped_reader_gets_the_file_of_a_read_too_large_to_return(self) -> None:
        """A job has no campus and no assignee: the role's scope must not hide the caller's own."""
        user = self.sign_in_with(*self.keys, scope=RecordScope.ASSIGNED)
        job = self.finished_job(created_by=user.pk, payload={"scope_permission": [*self.keys]})

        self.assertEqual(self.download(job).status_code, 200)

    def test_losing_the_key_it_was_queued_under_loses_the_file(self) -> None:
        user = self.sign_in_with(*self.keys)
        job = self.finished_job(created_by=user.pk, payload={"scope_permission": [self.export_key]})
        self.assertEqual(self.download(job).status_code, 404)

        grant(user, self.export_key)

        self.assertEqual(self.download(job).status_code, 200)

    def test_a_portal_user_is_refused(self) -> None:
        user = UserFactory(tenant=self.tenant)
        grant(user, *self.keys, is_restricted_principal=True)
        authenticate(self.client, user)

        self.assertEqual(self.download(self.finished_job(created_by=user.pk)).status_code, 403)
