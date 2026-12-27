"""`POST /hr-report-exports/{job_id}:download` (module doc §16)."""

from __future__ import annotations

from apps.hr_leave.tests.base import HrAPITestCase
from core.jobs.tests.downloads import ReportFileDownloadTests


class HrReportDownloadTests(ReportFileDownloadTests, HrAPITestCase):
    path = "hr-report-exports"
    job_type = "hr-leave.report-export"
    purpose = "hr.report-export"
    keys = ("hr.report.view",)
    export_key = "hr.report.export"
    features = ("module.hr", "module.attendance")
