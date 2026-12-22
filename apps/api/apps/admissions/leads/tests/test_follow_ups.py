"""The hourly follow-up sweep and `admissions.followup-due` (module doc §12, D10)."""

from __future__ import annotations

import datetime
from unittest import mock

from celery.schedules import crontab
from django.conf import settings
from django.utils import timezone
from rest_framework import status

from apps.admissions.models import Lead, LeadStage
from apps.admissions.tests.base import AdmissionsAPITestCase
from apps.admissions.tests.factories import disable_feature
from apps.admissions.views import FEATURE
from core.notifications.models import Notification
from core.tenancy.context import tenant_atomic, tenant_context

EVENT = "admissions.followup-due"


class FollowUpSweepTests(AdmissionsAPITestCase):
    def sweep(self) -> int:
        from apps.admissions.leads.services import remind_tenant_follow_ups

        with tenant_atomic(self.tenant.id):
            return remind_tenant_follow_ups(self.tenant.id)

    def reminders(self, lead: Lead) -> list:
        with tenant_context(self.tenant.id):
            rows = Notification.objects.filter(event_key=EVENT, source_id=lead.pk)
            return list(rows.values_list("user_id", flat=True))

    def due_lead(self, **overrides) -> Lead:
        fields = {
            "assigned_to": self.user.pk,
            "next_follow_up_at": timezone.now() - datetime.timedelta(minutes=30),
        }
        fields.update(overrides)
        return self.make_lead(**fields)

    def test_follow_up_reminded_once_per_due_time(self) -> None:
        lead = self.due_lead()

        self.assertEqual(self.sweep(), 1)
        self.assertEqual(self.sweep(), 0)
        self.assertEqual(self.reminders(lead), [self.user.pk])
        with tenant_context(self.tenant.id):
            lead.refresh_from_db()
        self.assertIsNotNone(lead.follow_up_reminded_at)

        # Moving the follow-up through the API re-arms it.
        self.allow("admissions.lead.view", "admissions.lead.update")
        moved = (timezone.now() - datetime.timedelta(minutes=5)).isoformat()
        response = self.client.patch(
            f"/api/v1/leads/{lead.pk}", {"next_follow_up_at": moved}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

        self.assertEqual(self.sweep(), 1)
        self.assertEqual(self.reminders(lead), [self.user.pk, self.user.pk])

    def test_one_failing_reminder_does_not_stop_the_others(self) -> None:
        from apps.admissions import notifications

        first = self.due_lead(next_follow_up_at=timezone.now() - datetime.timedelta(hours=2))
        broken = self.due_lead(next_follow_up_at=timezone.now() - datetime.timedelta(hours=1))
        last = self.due_lead()
        real = notifications.notify_follow_up_due

        def notify(lead, **kwargs):
            if lead.pk == broken.pk:
                raise RuntimeError("template render failed")
            real(lead, **kwargs)

        with (
            mock.patch.object(notifications, "notify_follow_up_due", side_effect=notify),
            self.assertLogs("apps.admissions.leads.services", level="ERROR") as logs,
        ):
            self.assertEqual(self.sweep(), 2)

        self.assertIn(str(broken.pk), logs.output[0])
        with tenant_context(self.tenant.id):
            stamped = {
                lead.pk: lead.follow_up_reminded_at is not None
                for lead in Lead.objects.filter(pk__in=[first.pk, broken.pk, last.pk])
            }
        self.assertEqual(stamped, {first.pk: True, broken.pk: False, last.pk: True})
        self.assertEqual(self.reminders(broken), [])

    def test_the_front_desk_is_read_once_per_sweep(self) -> None:
        from apps.admissions import notifications

        self.make_staff("reception")
        for _ in range(3):
            self.due_lead(assigned_to=None)

        with mock.patch.object(
            notifications, "role_recipients", wraps=notifications.role_recipients
        ) as lookup:
            self.assertEqual(self.sweep(), 3)

        self.assertEqual(lookup.call_count, 1)

    def test_an_unowned_lead_reminds_the_front_desk_roles(self) -> None:
        admission = self.make_staff("admission_staff")
        reception = self.make_staff("reception")
        self.make_staff("principal")
        lead = self.due_lead(assigned_to=None)

        self.sweep()

        self.assertEqual(set(self.reminders(lead)), {admission.pk, reception.pk})

    def test_future_closed_and_unscheduled_leads_are_left_alone(self) -> None:
        future = self.due_lead(next_follow_up_at=timezone.now() + datetime.timedelta(hours=2))
        lost = self.due_lead(stage=LeadStage.LOST, lost_reason="Moved city")
        converted = self.due_lead(stage=LeadStage.CONVERTED)
        unscheduled = self.due_lead(next_follow_up_at=None)

        self.assertEqual(self.sweep(), 0)

        for lead in (future, lost, converted, unscheduled):
            with self.subTest(lead=lead.student_name):
                self.assertEqual(self.reminders(lead), [])

    def test_a_school_with_admissions_off_is_not_reminded(self) -> None:
        lead = self.due_lead()
        disable_feature(self.tenant, FEATURE)

        self.assertEqual(self.sweep(), 0)

        self.assertEqual(self.reminders(lead), [])
        with tenant_context(self.tenant.id):
            lead.refresh_from_db()
        self.assertIsNone(lead.follow_up_reminded_at)

    def test_the_sweep_runs_hourly_at_minute_five(self) -> None:
        entry = settings.CELERY_BEAT_SCHEDULE["admissions-follow-ups"]

        self.assertEqual(entry["task"], "apps.admissions.tasks.remind_follow_ups")
        self.assertEqual(entry["schedule"], crontab(minute="5"))

    def test_the_beat_task_sweeps_every_tenant(self) -> None:
        from apps.admissions.tasks import remind_follow_ups

        lead = self.due_lead()

        outcome = remind_follow_ups()

        self.assertEqual(outcome["failed"], 0)
        self.assertGreaterEqual(outcome["affected"], 1)
        self.assertEqual(self.reminders(lead), [self.user.pk])
