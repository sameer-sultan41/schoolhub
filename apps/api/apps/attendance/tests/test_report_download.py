"""`POST /attendance-report-exports/{job_id}:download` (module doc §16)."""

from __future__ import annotations

from apps.attendance.tests.base import AttendanceAPITestCase
from core.jobs.tests.downloads import ReportFileDownloadTests


class AttendanceReportDownloadTests(ReportFileDownloadTests, AttendanceAPITestCase):
    path = "attendance-report-exports"
    job_type = "attendance.report-export"
    purpose = "attendance.report-export"
    keys = ("attendance.report.view",)
    export_key = "attendance.report.export"
    features = ("module.attendance",)
