"""Cross-tenant isolation on every hr_leave route (ADR-0004).

`/hr-settings` has no path id: it is one row per school, resolved from the caller's tenant, so
the leak to rule out is reading or writing the *other* school's row, or naming the other
school's rows (a role, a leave type) inside one's own settings. Every route added later gets
its entry here.
"""

from __future__ import annotations

import uuid

from rest_framework import status

from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    LeaveTypeFactory,
    TenantFactory,
    configure_hr,
    enable_feature,
)
from core.rbac.models import Role
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

SETTINGS = "/api/v1/hr-settings"


class HrCrossTenantTestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.hr")
        enable_feature(self.other, "module.attendance")
        configure_hr(
            self.other,
            leave_year={"basis": "fiscal", "start_month": 1},
            escalation_days=9,
            coverage_min_ratio=0.2,
        )
        with tenant_context(self.other.id):
            self.other_type = LeaveTypeFactory(tenant=self.other)
        self.other_role = Role.objects.create(tenant=self.other, slug="other-role", name="Other")

    def other_hr(self) -> dict:
        with tenant_context(self.other.id):
            return dict(TenantSettings.objects.get(tenant=self.other).hr)


class HrSettingsCrossTenantTests(HrCrossTenantTestCase):
    def test_hr_settings_cross_tenant_404(self) -> None:
        """The route has no id to 404 on, so this asserts isolation: the caller reads their own
        defaults, never the other school's settings. (The name comes from the task brief.)"""
        data = self.client.get(SETTINGS).json()["data"]

        self.assertEqual(data["leave_year"], {"basis": "session", "start_month": 7})
        self.assertEqual(data["escalation_days"], 3)

    def test_a_patch_never_touches_another_schools_row(self) -> None:
        before = self.other_hr()

        response = self.client.patch(
            SETTINGS, {"escalation_days": 2, "leave_year": {"basis": "fiscal"}}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.other_hr(), before)

    def test_another_schools_role_cannot_be_named_in_a_chain(self) -> None:
        chain = [{"kind": "role", "role_id": str(self.other_role.pk)}]

        response = self.client.patch(
            SETTINGS, {"default_leave_approval_chain": chain}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.json()["error"]["code"], "validation_error")

    def test_another_schools_leave_type_cannot_be_a_sick_type(self) -> None:
        for leave_type_id in (self.other_type.pk, uuid.uuid4()):
            with self.subTest(leave_type_id=leave_type_id):
                response = self.client.patch(
                    SETTINGS,
                    {"anomaly_rules": {"sick_leave_type_ids": [str(leave_type_id)]}},
                    format="json",
                )

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
