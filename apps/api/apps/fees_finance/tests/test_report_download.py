"""`POST /finance-report-exports/{job_id}:download` (§16)."""

from __future__ import annotations

from apps.fees_finance.tests.base import FeesFinanceAPITestCase
from core.jobs.tests.downloads import ReportFileDownloadTests


class FinanceReportDownloadTests(ReportFileDownloadTests, FeesFinanceAPITestCase):
    path = "finance-report-exports"
    job_type = "fees.export-report"
    purpose = "fees.report-export"
    keys = ("fees.report.view",)
    export_key = "fees.report.export"
    features = ("module.fees_finance",)
