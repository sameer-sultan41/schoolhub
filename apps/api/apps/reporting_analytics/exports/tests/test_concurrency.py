"""Two export requests at once, each on its own connection (L30, L170)."""

from __future__ import annotations

from unittest import mock

from django.test import TransactionTestCase, override_settings
from rest_framework.test import APIClient

from apps.fees_finance.tests.factories import enable_feature, jwt_only_client
from apps.reporting_analytics.catalog.engine import ReportConfig
from apps.reporting_analytics.exports.services import EXPORT_JOB, TooManyExports, queue_export
from apps.reporting_analytics.exports.tests.base import EXPORT
from apps.reporting_analytics.tasks import export_report_task
from apps.reporting_analytics.tests.base import BASE
from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.jobs.models import BackgroundJob
from core.rbac.models import User
from core.reports.tests.support import (
    SOURCE_EXPORT_KEY,
    SOURCE_FEATURE,
    VIEW_KEY,
    fake_report,
    only_reports,
)
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import RaceMixin


class ExportRaceTests(RaceMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.reports")
            enable_feature(self.tenant, SOURCE_FEATURE)
        self.user, self.colleague = self.exporter(), self.exporter()
        self.definition = fake_report()
        self.enterContext(only_reports(self.definition))
        # Run at once, the first job would finish before the second request counts it.
        self.enterContext(mock.patch.object(export_report_task, "apply_async"))

    def exporter(self) -> User:
        with tenant_atomic(self.tenant.id):
            user = UserFactory(tenant=self.tenant)
            grant(user, VIEW_KEY, SOURCE_EXPORT_KEY, EXPORT)
        return user

    def queue(self, user: User) -> BackgroundJob:
        return queue_export(
            definition=self.definition,
            user=user,
            tenant=self.tenant,
            config=ReportConfig(filters={}, period=None, compare=None),
            fmt="csv",
            on=self.tenant.local_date(),
        )

    def job_count(self) -> int:
        with tenant_atomic(self.tenant.id):
            return BackgroundJob.objects.filter(job_type=EXPORT_JOB).count()

    @override_settings(REPORT_EXPORTS_PER_PERSON=1)
    def test_two_simultaneous_exports_cannot_pass_the_limit(self) -> None:
        refusal = self.race(lambda: self.queue(self.user), lambda: self.queue(self.user))

        self.assertIsInstance(refusal, TooManyExports)
        self.assertEqual(self.job_count(), 1)

    @override_settings(REPORT_EXPORTS_PER_SCHOOL=1)
    def test_two_people_at_once_cannot_pass_the_schools_limit(self) -> None:
        refusal = self.race(lambda: self.queue(self.user), lambda: self.queue(self.colleague))

        self.assertIsInstance(refusal, TooManyExports)
        self.assertEqual(self.job_count(), 1)

    def test_two_requests_at_once_with_one_key_make_one_job(self) -> None:
        answers = []

        def send(client: APIClient) -> None:
            answers.append(
                client.post(
                    f"{BASE}/library.fake:export",
                    {"format": "csv"},
                    format="json",
                    headers={"Idempotency-Key": "once"},
                )
            )

        first, second = jwt_only_client(self.user), jwt_only_client(self.user)
        self.race(lambda: send(first), lambda: send(second))

        self.assertEqual([answer.status_code for answer in answers], [202, 202])
        self.assertEqual(answers[0].json()["data"], answers[1].json()["data"])
        self.assertEqual(self.job_count(), 1)
