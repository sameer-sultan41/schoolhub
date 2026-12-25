"""Fees numbers keep their counters and pattern rules on the shared pattern code."""

from __future__ import annotations

import datetime

from django.test import TestCase

from apps.fees_finance import numbering
from apps.school_organization.tests.factories import TenantFactory
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantCounter, TenantSettings

DAY = datetime.date(2026, 8, 10)


class FeesNumberingTests(TestCase):
    def setUp(self) -> None:
        self.tenant = TenantFactory()

    def seed(self, scope: str, series: str) -> None:
        TenantCounter.objects.create(tenant=self.tenant, scope=scope, series=series, next_value=42)

    def test_existing_counter_continues_after_the_move(self) -> None:
        tenant_id = self.tenant.id
        with tenant_context(tenant_id):
            self.seed("invoice_number", "INV-2026-")
            self.seed("receipt_number", "RCP-2026-")
            self.seed("expense_number", "EXP-2026-")

            invoice = numbering.allocate_invoice_no(tenant_id=tenant_id, issue_date=DAY)
            receipt = numbering.allocate_receipt_no(tenant_id=tenant_id, issued_on=DAY)
            expense = numbering.allocate_expense_no(tenant_id=tenant_id, on_date=DAY)

        self.assertEqual(
            [invoice, receipt, expense], ["INV-2026-00042", "RCP-2026-00042", "EXP-2026-00042"]
        )

    def test_a_stored_pattern_with_a_width_on_the_year_still_works(self) -> None:
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant,
                defaults={"finance": {"invoice_number_pattern": "F{year:04d}/{seq}"}},
            )
            self.seed("invoice_number", "F2026/")

            invoice = numbering.allocate_invoice_no(tenant_id=self.tenant.id, issue_date=DAY)

        self.assertEqual(invoice, "F2026/42")
