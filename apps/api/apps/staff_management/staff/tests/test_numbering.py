"""Employee numbers keep their counter on the shared pattern code."""

from __future__ import annotations

import datetime

from django.test import TestCase

from apps.school_organization.tests.factories import CampusFactory, TenantFactory
from apps.staff_management.staff.services.numbering import allocate_employee_number
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantCounter


class EmployeeNumberingTests(TestCase):
    def test_existing_counter_continues_after_the_move(self) -> None:
        tenant = TenantFactory()
        with tenant_context(tenant.id):
            TenantCounter.objects.create(
                tenant=tenant, scope="employee_number", series="EMP-2026-", next_value=42
            )

            number = allocate_employee_number(
                campus=CampusFactory(tenant=tenant),
                joining_date=datetime.date(2026, 8, 10),
                tenant_id=tenant.id,
            )

        self.assertEqual(number, "EMP-2026-0042")
