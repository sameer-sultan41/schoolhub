"""The 15-minute sweep: which runs it starts, pauses, skips and closes."""

from __future__ import annotations

import datetime
from typing import Any
from unittest import mock
from zoneinfo import ZoneInfo

from django.test import override_settings

from apps.fees_finance.tests.factories import disable_feature, enable_feature
from apps.reporting_analytics.models import ReportDelivery, ReportSchedule
from apps.reporting_analytics.schedules import sweep as sweep_module
from apps.reporting_analytics.schedules.recipients import resolve_recipients
from apps.reporting_analytics.schedules.tests.base import OVERSEER_KEYS, OWNER_KEYS
from apps.reporting_analytics.schedules.tests.sending import (
    DELIVERED,
    EXPORTER_KEYS,
    FAILED,
    PAUSED,
    SendingTestCase,
    at,
    broken_query,
)
from apps.reporting_analytics.tests.base import EXPORT, RUN
from apps.reporting_analytics.tests.factories import RecordingBuilder
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    TenantFactory,
    TermFactory,
    UserFactory,
    grant,
    grant_default_role,
)
from core.rbac.models import UserRole
from core.reports.tests.support import SOURCE_EXPORT_KEY, SOURCE_FEATURE
from core.reports.types import FilterSpec
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant, TenantStatus


class DueScheduleTests(SendingTestCase):
    def test_a_due_schedule_is_sent_and_moves_to_the_next_day(self) -> None:
        schedule = self.scheduled()

        self.sweep(at(10, 6, 45))
        self.assertEqual(self.runs(schedule), [])
        self.sweep(at(10, 7, 0))

        self.assert_run(schedule, "succeeded")
        self.assert_delivery("delivered")
        self.assertEqual(self.told(DELIVERED), [self.user.pk])
        moved = self.row(schedule)
        self.assertEqual(moved.next_run_at, datetime.datetime(2026, 9, 11, 2, tzinfo=datetime.UTC))
        self.assertEqual(moved.last_run_at, datetime.datetime(2026, 9, 10, 2, tzinfo=datetime.UTC))

    def test_role_with_nobody_in_it_gives_skipped_run(self) -> None:
        member = UserFactory(tenant=self.tenant)
        role = grant(member, *EXPORTER_KEYS)
        schedule = self.scheduled(recipients={"role_ids": [str(role.pk)]})
        UserRole.objects.filter(role=role).delete()

        self.sweep(at(10, 7))

        self.assert_run(schedule, "skipped", "no_recipients")
        self.assertEqual(self.told(FAILED), [self.user.pk])

    def test_due_time_on_a_delivered_date_advances_without_a_second_run(self) -> None:
        schedule = self.scheduled()
        self.add_run(schedule, datetime.date(2026, 9, 10))

        self.sweep(at(10, 7))

        self.assertEqual(len(self.runs(schedule)), 1)
        self.assertEqual(self.told(DELIVERED), [])
        self.assertEqual(
            self.row(schedule).next_run_at, datetime.datetime(2026, 9, 11, 2, tzinfo=datetime.UTC)
        )

    def test_outage_delivers_only_latest_time(self) -> None:
        schedule = self.scheduled()

        self.sweep(at(13, 8))

        self.assertEqual(self.only_run(schedule).local_date, datetime.date(2026, 9, 13))
        self.assertEqual(self.told(DELIVERED), [self.user.pk])
        self.assertEqual(
            self.row(schedule).next_run_at, datetime.datetime(2026, 9, 14, 2, tzinfo=datetime.UTC)
        )

    def test_period_uses_due_time_not_run_time(self) -> None:
        build = RecordingBuilder()
        self.register(period="range", build=build)
        report = self.save_report(config={"period": {"name": "yesterday"}})
        self.scheduled(report=report, run_at={"time": "23:45"})

        self.sweep(at(11, 0, 5))

        ninth = datetime.date(2026, 9, 9)
        self.assertEqual(build.filters, {"start_date": ninth, "end_date": ninth})

    def test_owner_with_broken_filter_fails_run(self) -> None:
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
        self.register(filters=(FilterSpec("campus", "reference", options="campus"),))
        report = self.save_report(config={"filters": {"campus": str(campus.pk)}})
        schedule = self.scheduled(report=report)
        with tenant_context(self.tenant.id):
            Campus.objects.filter(pk=campus.pk).update(deleted_at=campus.created_at)

        self.sweep(at(10, 7))

        self.assert_run(schedule, "failed", "filters_invalid")
        self.assertEqual(self.told(FAILED), [self.user.pk])
        self.assertIsNotNone(self.row(schedule).next_run_at)

    def test_a_period_without_a_term_fails_the_run(self) -> None:
        self.register(period="range")
        report = self.save_report(config={"period": {"name": "this_term"}})
        schedule = self.scheduled(report=report)

        self.sweep(at(10, 7))

        self.assert_run(schedule, "failed", "no_matching_term")

    def test_role_grown_past_50_fails_with_reason(self) -> None:
        members = [UserFactory(tenant=self.tenant) for _ in range(2)]
        schedule = self.scheduled(*members)

        with override_settings(REPORT_SCHEDULE_RECIPIENTS=1):
            self.sweep(at(10, 7))

        self.assert_run(schedule, "failed", "too_many_recipients")
        self.assertEqual(self.told(FAILED), [self.user.pk])
        with tenant_context(self.tenant.id):
            self.assertFalse(ReportDelivery.objects.exists())

    def test_module_off_skips_then_resumes(self) -> None:
        schedule = self.scheduled()
        disable_feature(self.tenant, SOURCE_FEATURE)
        self.sweep(at(10, 7))
        self.assert_run(schedule, "skipped", "module_off")
        self.assertEqual(self.told(FAILED), [])

        enable_feature(self.tenant, SOURCE_FEATURE)
        self.sweep(at(11, 7))

        self.assertEqual([run.status for run in self.runs(schedule)], ["skipped", "succeeded"])

    def test_one_bad_schedule_does_not_stop_others(self) -> None:
        bad = self.scheduled(run_at={"time": "06:00"})
        good = self.scheduled()

        def people(schedule: ReportSchedule) -> Any:
            if str(schedule.pk) == bad["id"]:
                broken_query("Ayesha")
            return resolve_recipients(schedule)

        with (
            mock.patch.object(sweep_module, "resolve_recipients", people),
            self.assertLogs(sweep_module.logger, "ERROR") as logs,
        ):
            self.sweep(at(10, 7))

        self.assert_run(good, "succeeded")
        self.assertIn(bad["id"], logs.output[0])
        self.assertNotIn("Ayesha", "\n".join(logs.output))
        self.assert_run(bad, "failed", "error")
        # It moved on, so the next sweep neither tries again nor tells the owner again.
        self.sweep(at(10, 7, 15))
        self.assertEqual(self.only_run(bad).reason, "error")
        self.assertEqual(self.told(FAILED), [self.user.pk])
        self.assertEqual(
            self.row(bad).next_run_at, datetime.datetime(2026, 9, 11, 1, tzinfo=datetime.UTC)
        )


class PausingTests(SendingTestCase):
    def _assert_paused(self, schedule: dict[str, Any], reason: str) -> None:
        row = self.row(schedule)
        self.assertEqual((row.is_active, row.paused_reason, row.next_run_at), (False, reason, None))
        self.assertEqual(self.runs(schedule), [])

    def _owner_keeps_all_but(self, key: str) -> None:
        self.lose_all_keys(self.user)
        grant(self.user, *(held for held in OWNER_KEYS if held != key))

    def test_owner_without_source_key_pauses_schedule(self) -> None:
        schedule = self.scheduled()
        self._owner_keeps_all_but(SOURCE_EXPORT_KEY)

        self.sweep(at(10, 7))
        self.sweep(at(10, 7, 15))

        self._assert_paused(schedule, "owner_lost_access")
        self.assertEqual(self.told(PAUSED), [self.user.pk])

    def test_owner_without_reports_key_pauses_schedule(self) -> None:
        schedule = self.scheduled()
        self._owner_keeps_all_but(EXPORT)

        self.sweep(at(10, 7))

        self._assert_paused(schedule, "owner_lost_access")

    def test_deactivated_owner_pauses_and_tells_school_admin(self) -> None:
        colleague, _ = self.staff(RUN)
        schedule = self.scheduled(colleague)
        admin = UserFactory(tenant=self.tenant)
        grant_default_role(admin, "school_admin")
        # A school's own role that holds the key counts as much as the default one.
        overseer, _ = self.staff(*OVERSEER_KEYS)
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])

        self.sweep(at(10, 7))

        self._assert_paused(schedule, "owner_inactive")
        self.assertCountEqual(self.told(PAUSED), [admin.pk, overseer.pk])


class SchoolTests(SendingTestCase):
    def test_one_school_failing_does_not_stop_others(self) -> None:
        schedule = self.scheduled()
        broken = TenantFactory()
        real = sweep_module.is_feature_enabled

        def enabled(key: str, *, tenant_id: Any) -> bool:
            if tenant_id == broken.pk:
                broken_query()
            return real(key, tenant_id=tenant_id)

        with mock.patch.object(sweep_module, "is_feature_enabled", enabled):
            result = self.sweep(at(10, 7))

        self.assertEqual(result["failed"], 1)
        self.assert_run(schedule, "succeeded")

    def test_a_suspended_school_is_left_alone(self) -> None:
        schedule = self.scheduled()
        Tenant.objects.filter(pk=self.tenant.pk).update(status=TenantStatus.SUSPENDED)

        self.sweep(at(10, 7))

        self.assertEqual(self.runs(schedule), [])

    def test_a_school_with_reporting_off_is_left_alone(self) -> None:
        schedule = self.scheduled()
        disable_feature(self.tenant, "module.reports")

        self.sweep(at(10, 7))

        self.assertEqual(self.runs(schedule), [])
        self.assertTrue(self.row(schedule).is_active)


class ReschedulingTests(SendingTestCase):
    def test_a_new_school_timezone_moves_the_next_run(self) -> None:
        schedule = self.scheduled()
        self.tenant.timezone = "Asia/Dubai"
        self.tenant.save(update_fields=["timezone"])

        dubai = ZoneInfo("Asia/Dubai")
        with (
            mock.patch(
                "django.utils.timezone.now",
                return_value=datetime.datetime(2026, 9, 9, 10, tzinfo=datetime.UTC),
            ),
            self.captureOnCommitCallbacks(execute=True),
        ):
            sweep_module.sweep_school(self.tenant.pk)

        row = self.row(schedule)
        self.assertEqual(row.timezone, "Asia/Dubai")
        self.assertEqual(row.next_run_at, datetime.datetime(2026, 9, 10, 7, tzinfo=dubai))

    def test_a_term_added_later_gives_a_term_end_schedule_its_next_run(self) -> None:
        schedule = self.scheduled(frequency="term_end")
        self.assertIsNone(schedule["next_run_at"])
        with tenant_context(self.tenant.id):
            TermFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant),
                start_date=datetime.date(2026, 8, 1),
                end_date=datetime.date(2026, 9, 30),
            )

        self.sweep(at(10, 7))

        self.assertEqual(
            self.row(schedule).next_run_at, datetime.datetime(2026, 9, 30, 2, tzinfo=datetime.UTC)
        )
