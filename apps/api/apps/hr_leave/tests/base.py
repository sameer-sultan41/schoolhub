"""Shared setup for the hr_leave tests.

Both module flags are on, because every hr route needs them (`views.HrModulesEnabled`), and a
test that failed on `module_disabled` would say nothing about what it asserts. The acting user
holds exactly the keys a test names, or every key the module registers through
`allow_everything`, so a denial can only come from what the test is about.
"""

from __future__ import annotations

import datetime
from unittest import mock
from zoneinfo import ZoneInfo

from rest_framework.test import APITestCase

from apps.hr_leave.tests.factories import (
    CampusFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from core.rbac.registry import registry
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant

# UTC+5 with no DST: before 05:00 there, the UTC date is still the day before.
KARACHI = ZoneInfo("Asia/Karachi")


class HrAPITestCase(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        enable_feature(self.tenant, "module.hr")
        enable_feature(self.tenant, "module.attendance")

        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.staff = StaffFactory(tenant=self.tenant, campus=self.campus)

    def allow(self, *keys: str, user=None) -> None:
        grant(user or self.user, *keys)

    def allow_everything(self, user=None) -> None:
        """Every key the module declares, plus the settings keys its settings route reads."""
        keys = [spec.key for spec in registry.for_module("hr")]
        self.allow(*keys, "school.settings.view", "school.settings.update", user=user)

    def school_clock(self, local: datetime.datetime):
        """Put the school in Karachi and freeze the clock at ``local`` (a Karachi time).

        Returns the patcher; use it as a context manager.
        """
        Tenant.objects.filter(pk=self.tenant.pk).update(timezone=str(KARACHI))
        self.tenant.refresh_from_db()
        return mock.patch("django.utils.timezone.now", return_value=local.astimezone(datetime.UTC))

    def field_errors(self, response) -> set[str]:
        return {detail["field"] for detail in response.json()["error"]["details"]}
