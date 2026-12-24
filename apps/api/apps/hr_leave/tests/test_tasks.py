"""The daily sweeps run only for schools with `module.hr` on."""

from __future__ import annotations

from unittest import mock

from apps.hr_leave import tasks
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import TenantFactory, enable_feature
from core.tenancy.features import invalidate_feature_cache


class SweepFeatureGateTests(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        # A flag resolved by an earlier test must not answer for this one.
        invalidate_feature_cache()
        self.hr_off = TenantFactory()
        enable_feature(self.hr_off, "module.attendance")

    def swept_tenants(self, task, step_name: str) -> set:
        with mock.patch.object(tasks, step_name, return_value=0) as step:
            task()
        return {call.kwargs["tenant_id"] for call in step.call_args_list}

    def test_accrual_skips_a_school_with_hr_off(self) -> None:
        swept = self.swept_tenants(tasks.accrue_leave_balances, "accrue_tenant_balances")

        self.assertIn(self.tenant.id, swept)
        self.assertNotIn(self.hr_off.id, swept)

    def test_year_close_skips_a_school_with_hr_off(self) -> None:
        swept = self.swept_tenants(tasks.close_leave_years, "close_tenant_ended_years")

        self.assertIn(self.tenant.id, swept)
        self.assertNotIn(self.hr_off.id, swept)
