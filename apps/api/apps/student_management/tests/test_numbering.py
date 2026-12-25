"""Admission numbers keep their counter on the shared pattern code."""

from __future__ import annotations

import datetime

from django.test import TestCase

from apps.school_organization.tests.factories import CampusFactory, TenantFactory
from apps.student_management.services import allocate_admission_number
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantCounter


class AdmissionNumberingTests(TestCase):
    def test_existing_counter_continues_after_the_move(self) -> None:
        tenant = TenantFactory()
        with tenant_context(tenant.id):
            TenantCounter.objects.create(
                tenant=tenant, scope="admission_number", series="2026-", next_value=42
            )

            number = allocate_admission_number(
                campus=CampusFactory(tenant=tenant),
                admission_date=datetime.date(2026, 8, 10),
                tenant_id=tenant.id,
            )

        self.assertEqual(number, "2026-0042")
