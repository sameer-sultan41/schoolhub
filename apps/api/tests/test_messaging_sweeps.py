"""Scheduled jobs that message people leave out a school that is not in use.

Every job is run with one school suspended, then deprovisioned: it must visit one school fewer.
The library's job checks inside its own step and has its test in ``apps/library``.
"""

from __future__ import annotations

from django.test import TestCase

from apps.admissions.tasks import remind_follow_ups, remind_interviews, sweep_offers
from apps.examinations.tasks import remind_marks_entry
from apps.fees_finance.tasks import expire_fee_vouchers, send_fee_reminders
from apps.hr_leave.tasks import notify_leave_coverage, remind_pending_leave
from apps.inventory_assets.tasks import inventory_daily_notices
from apps.school_organization.tests.factories import TenantFactory
from apps.transport.tasks import transport_daily_notices
from core.tenancy.models import Tenant, TenantStatus

MESSAGING_SWEEPS = (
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
