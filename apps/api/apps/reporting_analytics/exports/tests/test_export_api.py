"""`POST /reports/{key}:export`: who may ask, what the job keeps, and the limits."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.test import override_settings
from django.utils import timezone

from apps.fees_finance.tests.factories import jwt_only_client
from apps.reporting_analytics.exports.services import EXPORT_JOB
from apps.reporting_analytics.exports.tests.base import EXPORT, ExportTestCase
from apps.reporting_analytics.tasks import export_report_task
from apps.reporting_analytics.tests.factories import RecordingBuilder
from apps.school_organization.tests.factories import UserFactory, grant
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.models import User
from core.reports.tests.support import SOURCE_EXPORT_KEY, VIEW_KEY
from core.reports.types import FilterSpec
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

APRIL = {"name": "custom", "start_date": "2026-04-01", "end_date": "2026-04-30"}


class ExportRequestTests(ExportTestCase):
    def test_export_needs_both_export_keys(self) -> None:
        self.register()
        for held, status in (
            ((VIEW_KEY, SOURCE_EXPORT_KEY), 403),
            ((VIEW_KEY, EXPORT), 403),
            ((SOURCE_EXPORT_KEY, EXPORT), 403),
            ((VIEW_KEY, SOURCE_EXPORT_KEY, EXPORT), 202),
        ):
            with self.subTest(held):
                user = UserFactory(tenant=self.tenant)
                grant(user, *held)
                response = self.request_export(jwt_only_client(user))
                self.assertEqual(response.status_code, status, response.content)

    def test_a_disabled_source_module_is_refused(self) -> None:
        self.register(features=("module.website",))

        response = self.request_export()

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_unknown_report_is_404(self) -> None:
        self.register()
        self.assertEqual(self.request_export(key="library.nothing").status_code, 404)

    def test_a_format_the_report_does_not_offer_is_refused(self) -> None:
        self.register(formats=("csv", "xlsx"))

        self.assert_refused(self.request_export(format="pdf"), "format")
        self.assertEqual(self.request_export(format="xlsx").status_code, 202)

    def test_filters_and_period_are_checked_before_a_job_is_made(self) -> None:
        self.register(period="range")

        self.assert_refused(self.request_export(period=APRIL, filters={"x": "1"}), "filters.x")
        self.assert_refused(self.request_export(), "period")
        no_term = self.request_export(period={"name": "this_term"})

        self.assertEqual(no_term.json()["error"]["code"], "no_matching_term")
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.exists())

    def test_a_number_or_date_no_job_could_use_is_refused_at_the_request(self) -> None:
        self.register(
            filters=(FilterSpec("rate", "decimal", maximum=Decimal(100), decimal_places=1),),
            period="range",
        )
        last_day = {"name": "custom", "start_date": "9999-12-30", "end_date": "9999-12-31"}

        for rate in ("100.1", "50.55"):
            with self.subTest(rate):
                refused = self.request_export(period=APRIL, filters={"rate": rate})
                self.assert_refused(refused, "filters.rate")
        self.assert_refused(self.request_export(period=last_day), "period")
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.exists())
        # At the limit, the job reads back the value it was given.
        self.exported(period=APRIL, filters={"rate": "100"})

    def test_the_job_is_sent_once_the_request_commits(self) -> None:
        self.register()
        assert_sent_on_commit(
            self,
            export_report_task,
            self.request_export,
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

    def test_the_period_is_fixed_when_the_export_is_requested(self) -> None:
        builder = RecordingBuilder()
        self.register(period="range", build=builder)
        # 02:00 on 1 September in Karachi is still 31 August in UTC.
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 2, 0)):
            job = self.queued(period={"name": "last_month"})

        self.assertEqual(
            job.payload["period"],
            {"name": "custom", "start_date": "2026-08-01", "end_date": "2026-08-31"},
        )
        # The job runs today, in another month.
        self.run_job(job)
        self.assertEqual(
            builder.filters,
            {"start_date": datetime.date(2026, 8, 1), "end_date": datetime.date(2026, 8, 31)},
        )

    def test_an_as_of_date_is_fixed_too(self) -> None:
        builder = RecordingBuilder()
        self.register(period="as_of", build=builder)
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 2, 0)):
            job = self.queued(period={"name": "yesterday"})

        self.run_job(job)

        self.assertEqual(builder.filters, {"as_of": datetime.date(2026, 8, 31)})

    def test_the_job_gets_the_filters_a_run_gets(self) -> None:
        exported, shown = RecordingBuilder(), RecordingBuilder()
        filters = (
            FilterSpec("since", "date"),
            FilterSpec("minimum", "decimal"),
            FilterSpec("status", "enum", choices=("open", "closed")),
            FilterSpec("unset", "date"),
        )
        sent = {"since": "2026-04-01", "minimum": "12.50", "status": "open"}
        self.register(
            filters=filters,
            build=lambda context: (shown if context.mode == "view" else exported)(context),
        )

        self.run_report(filters=sent)
        self.exported(filters=sent)

        self.assertEqual(exported.filters, shown.filters)


class ExportLimitTests(ExportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.register()

    def colleague(self) -> User:
        user = UserFactory(tenant=self.tenant)
        grant(user, VIEW_KEY, SOURCE_EXPORT_KEY, EXPORT)
        return user

    def update(self, job: BackgroundJob, **fields) -> None:
        with tenant_context(self.tenant.id):
            BackgroundJob.objects.filter(pk=job.pk).update(**fields)

    def assert_too_many(self, response) -> None:
        self.assertEqual(response.status_code, 429, response.content)
        self.assertEqual(response.json()["error"]["code"], "too_many_exports")

    def test_fourth_unfinished_export_is_429(self) -> None:
        jobs = [self.queued() for _ in range(3)]
        self.update(jobs[0], status=JobStatus.RUNNING)

        self.assert_too_many(self.request_export())
        # Another person has their own three.
        self.assertEqual(self.request_export(jwt_only_client(self.colleague())).status_code, 202)

    def test_a_finished_export_frees_its_place(self) -> None:
        jobs = [self.queued() for _ in range(3)]
        for status in (JobStatus.SUCCEEDED, JobStatus.FAILED):
            with self.subTest(status):
                self.assert_too_many(self.request_export())
                self.update(jobs.pop(), status=status)
                self.assertEqual(self.request_export().status_code, 202)

    @override_settings(REPORT_EXPORTS_PER_SCHOOL=2)
    def test_the_school_has_a_limit_of_its_own(self) -> None:
        self.queued()
        self.queued(jwt_only_client(self.colleague()))

        self.assert_too_many(self.request_export(jwt_only_client(self.colleague())))

    def test_stale_job_does_not_block_exports(self) -> None:
        jobs = [self.queued() for _ in range(3)]
        almost, over = (timezone.now() - datetime.timedelta(minutes=age) for age in (55, 61))

        self.update(jobs[0], created_at=almost)
        self.assert_too_many(self.request_export())
        self.update(jobs[0], created_at=over)
        self.assertEqual(self.request_export().status_code, 202)

    def test_only_report_exports_count(self) -> None:
        for _ in range(3):
            self.update(self.queued(), job_type="export.students")

        self.assertEqual(self.request_export().status_code, 202)


class IdempotencyTests(ExportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.register()
        self.key = {"Idempotency-Key": "once"}

    def job_count(self) -> int:
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.filter(job_type=EXPORT_JOB).count()

    @override_settings(REPORT_EXPORTS_PER_PERSON=1)
    def test_a_replay_is_answered_at_the_limit(self) -> None:
        first = self.request_export(headers=self.key)
        again = self.request_export(headers=self.key)

        self.assertEqual((first.status_code, again.status_code), (202, 202), again.content)
        self.assertEqual(again.json()["data"], first.json()["data"])
        self.assertEqual(self.job_count(), 1)
        self.assertEqual(self.request_export().status_code, 429)

    def test_a_key_used_for_another_body_is_refused(self) -> None:
        self.request_export(headers=self.key)

        response = self.request_export(headers=self.key, format="xlsx")

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_reused")
        self.assertEqual(self.job_count(), 1)

    def test_a_colleagues_key_does_not_answer_with_their_job(self) -> None:
        colleague = UserFactory(tenant=self.tenant)
        grant(colleague, VIEW_KEY, SOURCE_EXPORT_KEY, EXPORT)
        own = self.queued(headers=self.key)

        theirs = self.queued(jwt_only_client(colleague), headers=self.key)

        self.assertNotEqual(own.pk, theirs.pk)
        self.assertEqual(theirs.created_by, colleague.pk)
