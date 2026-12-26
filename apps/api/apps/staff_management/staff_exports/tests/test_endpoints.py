"""`POST /staff-exports/{job_id}:download` (module doc §16)."""

from __future__ import annotations

from apps.staff_management.staff_exports.viewset import EXPORT_JOB
from apps.staff_management.tests.base import StaffManagementAPITestCase
from core.jobs.tests.base import run_on_commit
from core.jobs.tests.downloads import JobFileDownloadTests


class StaffExportDownloadTests(JobFileDownloadTests, StaffManagementAPITestCase):
    path = "staff-exports"
    job_type = EXPORT_JOB
    purpose = "staff.export"
    keys = ("staff.staff.export",)
    features = ("module.staff",)

    def test_an_export_just_made_downloads(self) -> None:
        """The job type here is spelled in `staff/viewset.py` too; this ties the two together."""
        self.allow(*self.keys)

        accepted = run_on_commit(self, lambda: self.client.post("/api/v1/staff-exports"))
        job_id = accepted.json()["data"]["job_id"]

        response = self.client.post(f"/api/v1/staff-exports/{job_id}:download")
        self.assertEqual(response.status_code, 200, response.content)
