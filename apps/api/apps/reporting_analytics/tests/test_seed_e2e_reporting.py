"""Tests for `seed_e2e_reporting`: the live lane's delivery.

Real Postgres via `TestCase`, as in core/rbac/tests/test_seed_e2e_data.py: the command writes
through `tenant_context`, so RLS has to be live.
"""

from __future__ import annotations

from django.core.management import call_command
from django.test import TestCase

from apps.fees_finance.services import REPORT_VIEW_KEY
from apps.fees_finance.tests.factories import enable_feature, jwt_only_client
from apps.reporting_analytics.management.commands.seed_e2e_reporting import (
    E2E_REPORT_DELIVERY_ID,
    E2E_REPORT_KEY,
    E2E_REPORT_NAME,
    E2E_REPORT_PERIOD,
)
from apps.reporting_analytics.models import (
    ReportDelivery,
    ReportSchedule,
    ReportScheduleRun,
    SavedReport,
)
from apps.reporting_analytics.tests.base import BASE, DELIVERIES, RUN
from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.rbac.management.commands.seed_e2e_data import E2E_ADMIN_EMAIL, E2E_TENANT_SLUG
from core.tenancy.context import tenant_context


class SeedE2EReportingTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory(slug=E2E_TENANT_SLUG)
        self.admin = UserFactory(tenant=self.tenant, email=E2E_ADMIN_EMAIL)
        for key in ("module.reports", "module.fees_finance"):
            enable_feature(self.tenant, key)
        grant(self.admin, RUN, REPORT_VIEW_KEY)
        self.api = jwt_only_client(self.admin)

    def test_the_admin_opens_the_delivery_and_runs_its_report(self) -> None:
        call_command("seed_e2e_reporting")

        response = self.api.get(f"{DELIVERIES}/{E2E_REPORT_DELIVERY_ID}")
        self.assertEqual(response.status_code, 200, response.content)
        shown = response.json()["data"]
        self.assertEqual((shown["report_name"], shown["file"]), (E2E_REPORT_NAME, "none"))
        self.assertEqual(shown["config"], {"filters": {}, "period": E2E_REPORT_PERIOD})
        run = self.api.post(f"{BASE}/{E2E_REPORT_KEY}:run", shown["config"], format="json")
        self.assertEqual(run.status_code, 200, run.content)

    def test_is_idempotent_and_its_schedule_is_never_due(self) -> None:
        call_command("seed_e2e_reporting")
        call_command("seed_e2e_reporting")

        with tenant_context(self.tenant.id):
            for model in (SavedReport, ReportSchedule, ReportScheduleRun, ReportDelivery):
                with self.subTest(model.__name__):
                    self.assertEqual(model.objects.count(), 1)
            schedule = ReportSchedule.objects.get()
        self.assertFalse(schedule.is_active)
        self.assertIsNone(schedule.next_run_at)
