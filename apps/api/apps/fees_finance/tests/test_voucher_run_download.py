"""`POST /voucher-runs/{job_id}:download` (§16)."""

from __future__ import annotations

from apps.fees_finance.tests.base import FeesFinanceAPITestCase
from core.jobs.tests.downloads import JobFileDownloadTests


class VoucherRunDownloadTests(JobFileDownloadTests, FeesFinanceAPITestCase):
    path = "voucher-runs"
    job_type = "fees.voucher-run"
    purpose = "fees.voucher-run"
    keys = ("fees.payment.collect",)
    features = ("module.fees_finance",)
