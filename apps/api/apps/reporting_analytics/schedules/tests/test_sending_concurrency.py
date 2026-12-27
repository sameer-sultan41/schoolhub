"""Sweeps and workers at the same moment, each on its own connection (L30)."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from unittest import mock

from django.db import connections
from django.test import TransactionTestCase
from django.utils import timezone

from apps.fees_finance.tests.factories import enable_feature
from apps.reporting_analytics.models import ReportDelivery, ReportSchedule, ReportScheduleRun
from apps.reporting_analytics.saved_reports.services import create_report
from apps.reporting_analytics.schedules.delivery import deliver, finish_delivery
from apps.reporting_analytics.schedules.services import create_schedule
from apps.reporting_analytics.schedules.sweep import run_due_schedule, sweep_school
from apps.reporting_analytics.schedules.tests.base import OWNER_KEYS
from apps.reporting_analytics.schedules.tests.sending import (
    DELIVERED,
    EXPORTER_KEYS,
    FAILED,
    mock_presigner,
)
from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.notifications.models import Notification
from core.reports.tests.support import SOURCE_FEATURE, fake_report, only_reports
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import LOCK_WAIT_SECONDS, RaceMixin


class SendingRaceTests(RaceMixin, TransactionTestCase):
    """A schedule to two people that is due now."""

    def setUp(self) -> None:
        super().setUp()
        self.presigner = mock_presigner()
        patcher = mock.patch("core.files.services.get_presigner", return_value=self.presigner)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.enterContext(only_reports(fake_report()))
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.reports")
            enable_feature(self.tenant, SOURCE_FEATURE)
            self.user, colleague = (UserFactory(tenant=self.tenant) for _ in range(2))
            grant(self.user, *OWNER_KEYS)
            grant(colleague, *EXPORTER_KEYS)
            report = create_report(
                user=self.user,
                tenant=self.tenant,
                name="Mine",
                report_key="library.fake",
                config={},
            )
            self.schedule = create_schedule(
                user=self.user,
                tenant=self.tenant,
                saved_report_id=report.pk,
                frequency="daily",
                run_at={"time": "07:00"},
                format="csv",
                recipients={"user_ids": [self.user.pk, colleague.pk], "role_ids": []},
            )
            ReportSchedule.objects.update(next_run_at=timezone.now())

    def start_run(self) -> list[ReportDelivery]:
        """The run's two deliveries, which nothing has claimed yet."""
        with (
            mock.patch("apps.reporting_analytics.schedules.sweep.send_deliveries"),
            tenant_atomic(self.tenant.id),
        ):
            run_due_schedule(self.schedule.pk, tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            return list(ReportDelivery.objects.order_by("pk"))

    def notices(self, event: str) -> int:
        with tenant_atomic(self.tenant.id):
            return Notification.objects.filter(event_key=event).count()

    def test_two_sweeps_create_one_run(self) -> None:
        def other_sweep() -> int:
            try:
                return sweep_school(self.tenant.pk)
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool, tenant_atomic(self.tenant.id):
            run_due_schedule(self.schedule.pk, tenant=self.tenant)
            # It ends while the first is uncommitted, so it passed the held schedule by.
            pool.submit(other_sweep).result(timeout=LOCK_WAIT_SECONDS)
        sweep_school(self.tenant.pk)

        with tenant_atomic(self.tenant.id):
            self.assertEqual(ReportScheduleRun.objects.get().status, "succeeded")
            self.assertEqual(ReportDelivery.objects.count(), 2)
        self.assertEqual(self.notices(DELIVERED), 2)

    def test_two_workers_deliver_once(self) -> None:
        delivery, _ = self.start_run()

        def work() -> None:
            deliver(tenant_id=self.tenant.pk, delivery_id=delivery.pk)

        self.race(work, work)

        with tenant_atomic(self.tenant.id):
            delivery.refresh_from_db()
        self.assertEqual((delivery.status, delivery.attempts), ("delivered", 1))
        self.presigner.put.assert_called_once()
        self.assertEqual(self.notices(DELIVERED), 1)

    def test_last_two_deliveries_close_run_once(self) -> None:
        first, second = self.start_run()

        ended = self.race(
            lambda: finish_delivery(first, status="failed", reason="error"),
            lambda: finish_delivery(second, status="failed", reason="error"),
        )

        self.assertIs(ended, True)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(ReportScheduleRun.objects.get().status, "failed")
        self.assertEqual(self.notices(FAILED), 1)
