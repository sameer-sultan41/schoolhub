"""Notice numbers keep their counter and pattern rules on the shared pattern code."""

from __future__ import annotations

import datetime

from django.test import TestCase

from apps.communication.notices.numbering import allocate_notice_no
from apps.school_organization.tests.factories import TenantFactory
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantCounter, TenantSettings

DAY = datetime.date(2026, 8, 10)


class NoticeNumberingTests(TestCase):
    def setUp(self) -> None:
        self.tenant = TenantFactory()

    def seed(self, series: str) -> None:
        TenantCounter.objects.create(
            tenant=self.tenant, scope="notice_number", series=series, next_value=42
        )

    def test_existing_counter_continues_after_the_move(self) -> None:
        with tenant_context(self.tenant.id):
            self.seed("NOT-2026-")

            number = allocate_notice_no(tenant_id=self.tenant.id, on_date=DAY)

        self.assertEqual(number, "NOT-2026-00042")

    def test_a_stored_pattern_with_a_width_on_the_year_still_works(self) -> None:
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant,
                defaults={"communication": {"notice_number_pattern": "N{year:04d}/{seq}"}},
            )
            self.seed("N2026/")

            number = allocate_notice_no(tenant_id=self.tenant.id, on_date=DAY)

        self.assertEqual(number, "N2026/42")
