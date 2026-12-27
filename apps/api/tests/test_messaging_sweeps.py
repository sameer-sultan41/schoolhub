"""Scheduled jobs that message people leave out a school that is not in use.

Every job is run with one school suspended, then deprovisioned: it must visit one school fewer.
Every scheduled job is in one of the two lists below, so a new one has to say which it is.
"""

from __future__ import annotations

from django.conf import settings
from django.test import SimpleTestCase, TestCase

from apps.admissions.tasks import remind_follow_ups, remind_interviews, sweep_offers
from apps.examinations.tasks import remind_marks_entry
from apps.fees_finance.tasks import expire_fee_vouchers, send_fee_reminders
from apps.hr_leave.tasks import close_leave_years, notify_leave_coverage, remind_pending_leave
from apps.inventory_assets.tasks import inventory_daily_notices
from apps.school_organization.tests.factories import TenantFactory
from apps.transport.tasks import transport_daily_notices
from core.tenancy.models import Tenant, TenantStatus

MESSAGING_SWEEPS = (
    close_leave_years,
    inventory_daily_notices,
    notify_leave_coverage,
    remind_follow_ups,
    remind_interviews,
    remind_marks_entry,
    remind_pending_leave,
    send_fee_reminders,
    sweep_offers,
    transport_daily_notices,
)

#: The other scheduled jobs, each with the reason it does not leave a suspended school out here.
OTHER_JOBS = {
    "apps.attendance.tasks.lock_expired_attendance": "sends nothing",
    "apps.fees_finance.tasks.expire_fee_vouchers": "sends nothing",
    "apps.fees_finance.tasks.expire_pending_online_payments": "sends nothing",
    "apps.fees_finance.tasks.reconcile_gateway_payments": "a receipt for money already paid",
    "apps.hr_leave.tasks.accrue_leave_balances": "sends nothing",
    "apps.library.tasks.run_library_overdue": "checks the status in its own step",
    "apps.platform_admin.tasks.close_expired_impersonations": "a security notice to the owner",
    "apps.platform_admin.tasks.dunning_sweep": "about the school's own subscription",
    "apps.platform_admin.tasks.expire_trials": "about the school's own subscription",
    "apps.platform_admin.tasks.lapse_overrides": "sends nothing",
    "apps.platform_admin.tasks.snapshot_all": "sends nothing",
    "apps.platform_admin.tasks.trial_reminders": "about the school's own subscription",
    "apps.reporting_analytics.tasks.prune_report_files": "sends nothing",
    "apps.reporting_analytics.tasks.sweep_report_schedules": "checks the status in its own step",
    "core.files.tasks.expire_pending_uploads": "sends nothing",
    "core.idempotency.tasks.prune_idempotency_records": "sends nothing",
    "core.jobs.tasks.prune_background_jobs": "sends nothing",
    "website_cms.recheck_active_custom_domains": "one notice when a served domain lapses",
    "website_cms.reverify_custom_domains": "checks the status in its own step",
}


class ScheduledJobTests(SimpleTestCase):
    def test_every_scheduled_job_says_whether_it_messages_people(self) -> None:
        scheduled = {entry["task"] for entry in settings.CELERY_BEAT_SCHEDULE.values()}
        messaging = {sweep.name for sweep in MESSAGING_SWEEPS}

        self.assertEqual(messaging & OTHER_JOBS.keys(), set())
        self.assertEqual(messaging | OTHER_JOBS.keys(), scheduled)


class MessagingSweepTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        TenantFactory()
        self.school = TenantFactory()

    def set_status(self, status: TenantStatus) -> None:
        Tenant.objects.filter(pk=self.school.pk).update(status=status)

    def test_a_school_not_in_use_is_left_out_until_it_is_reinstated(self) -> None:
        for sweep in MESSAGING_SWEEPS:
            for status in (TenantStatus.SUSPENDED, TenantStatus.DEPROVISIONED):
                with self.subTest(sweep=sweep.name, status=status):
                    self.set_status(TenantStatus.ACTIVE)
                    everyone = sweep()["tenants"]

                    self.set_status(status)

                    self.assertEqual(sweep()["tenants"], everyone - 1)

    def test_a_trial_or_past_due_school_is_visited(self) -> None:
        everyone = send_fee_reminders()["tenants"]
        for status in (TenantStatus.TRIAL, TenantStatus.PAST_DUE):
            with self.subTest(status=status):
                self.set_status(status)

                self.assertEqual(send_fee_reminders()["tenants"], everyone)

    def test_a_job_that_messages_nobody_still_visits_a_suspended_school(self) -> None:
        everyone = expire_fee_vouchers()["tenants"]

        self.set_status(TenantStatus.SUSPENDED)

        self.assertEqual(expire_fee_vouchers()["tenants"], everyone)
