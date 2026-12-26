"""Two changes at once, each on its own connection (L30, L180)."""

from __future__ import annotations

from django.test import TransactionTestCase, override_settings
from rest_framework.exceptions import APIException

from apps.fees_finance.tests.factories import enable_feature
from apps.reporting_analytics.models import ReportSchedule, SavedReport
from apps.reporting_analytics.saved_reports.services import create_report, delete_report
from apps.reporting_analytics.schedules.services import (
    ScheduleLimitReached,
    create_schedule,
    pause_schedule,
    resume_schedule,
)
from apps.reporting_analytics.schedules.tests.base import OWNER_KEYS
from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.api.exceptions import Conflict, DomainRuleViolation
from core.reports.tests.support import SOURCE_FEATURE, fake_report, only_reports
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import RaceMixin


class ScheduleRaceTests(RaceMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.enterContext(only_reports(fake_report()))
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.reports")
            enable_feature(self.tenant, SOURCE_FEATURE)
            self.user = UserFactory(tenant=self.tenant)
            grant(self.user, *OWNER_KEYS)
            self.first, self.second = self.saved("First"), self.saved("Second")

    def saved(self, name: str) -> SavedReport:
        return create_report(
            user=self.user, tenant=self.tenant, name=name, report_key="library.fake", config={}
        )

    def create(self, report: SavedReport) -> ReportSchedule:
        return create_schedule(
            user=self.user,
            tenant=self.tenant,
            saved_report_id=report.pk,
            frequency="daily",
            run_at={"time": "07:00"},
            format="csv",
            recipients={"user_ids": [self.user.pk], "role_ids": []},
        )

    def assert_one_active(self, refusal: object, kind: type[APIException]) -> None:
        self.assertIsInstance(refusal, kind)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(ReportSchedule.objects.filter(is_active=True).count(), 1)

    @override_settings(REPORT_SCHEDULES_PER_SCHOOL=1)
    def test_simultaneous_creates_cannot_pass_20_schedules(self) -> None:
        # Two saved reports, so only the school's lock makes the second one wait.
        refusal = self.race(lambda: self.create(self.first), lambda: self.create(self.second))
        self.assert_one_active(refusal, ScheduleLimitReached)

    @override_settings(REPORT_SCHEDULES_PER_SCHOOL=1)
    def test_a_resume_and_a_create_at_once_cannot_pass_the_limit(self) -> None:
        with tenant_atomic(self.tenant.id):
            paused = pause_schedule(self.create(self.first), user=self.user).after

        refusal = self.race(
            lambda: self.create(self.second),
            lambda: resume_schedule(paused, user=self.user, tenant=self.tenant),
        )
        self.assert_one_active(refusal, ScheduleLimitReached)

    def test_a_report_being_scheduled_cannot_be_deleted(self) -> None:
        refusal = self.race(
            lambda: self.create(self.first), lambda: delete_report(self.first, user=self.user)
        )
        self.assert_one_active(refusal, Conflict)

    def test_a_report_being_deleted_cannot_be_scheduled(self) -> None:
        refusal = self.race(
            lambda: delete_report(self.first, user=self.user), lambda: self.create(self.first)
        )
        self.assertIsInstance(refusal, DomainRuleViolation)
        with tenant_atomic(self.tenant.id):
            self.assertFalse(ReportSchedule.objects.exists())
