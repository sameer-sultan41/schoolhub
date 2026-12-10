"""Escalation and coverage notices (hr-leave.md §12, PR C task C1)."""

from __future__ import annotations

import datetime
from unittest import mock

from django.utils import timezone

from apps.attendance.models import LeaveApproval, LeaveRequest
from apps.hr_leave import reminders, tasks
from apps.hr_leave.leave_requests.tests.base import StaffLeaveAPITestCase
from apps.hr_leave.notifications import LEAVE_COVERAGE, LEAVE_ESCALATION
from apps.hr_leave.tests.factories import disable_feature
from apps.school_organization.tests.factories import grant_default_role
from core.notifications.models import Notification
from core.rbac.roles import HR_STAFF, SCHOOL_ADMIN
from core.tenancy.context import tenant_context
from core.tenancy.features import invalidate_feature_cache

ANY = {"kind": "any"}
DAY = datetime.timedelta(days=1)


class ReminderTestCase(StaffLeaveAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.hr_user = self.make_user()
        self.admin_user = self.make_user()
        grant_default_role(self.hr_user, HR_STAFF)
        grant_default_role(self.admin_user, SCHOOL_ADMIN)

    def created_on(self, request) -> datetime.date:
        return timezone.localdate(request.created_at)

    def notified(self, event_key: str) -> set:
        with tenant_context(self.tenant.id):
            return set(
                Notification.objects.filter(event_key=event_key).values_list("user_id", flat=True)
            )


class EscalationTests(ReminderTestCase):
    def due_on(self, day: datetime.date) -> list:
        with tenant_context(self.tenant.id):
            return [step.pk for step in reminders.due_escalations(day)]

    def test_escalation_sent_on_day_3_and_6_not_4(self) -> None:
        self.set_chain(ANY)
        request = self.submitted()
        with tenant_context(self.tenant.id):
            step_id = request.approvals.alive().get().pk
        created = self.created_on(request)

        self.assertEqual(self.due_on(created + 3 * DAY), [step_id])
        self.assertEqual(self.due_on(created + 6 * DAY), [step_id])
        for waited in (0, 1, 2, 4, 5):
            self.assertEqual(self.due_on(created + waited * DAY), [], f"day {waited}")

        sent = reminders.send_escalations(tenant_id=self.tenant.id, today=created + 3 * DAY)

        told = self.notified(LEAVE_ESCALATION)
        self.assertEqual(sent, len(told))
        self.assertTrue({self.approver.pk, self.hr_user.pk} <= told)
        self.assertNotIn(self.user.pk, told)  # the subject never hears about their own request

    def test_escalation_uses_previous_step_decision_date(self) -> None:
        self.set_chain(ANY, ANY)
        self.make_user("hr.leave-request.approve", "hr.leave-request.create")  # step 2 decider
        request = self.submitted()
        created = self.created_on(request)
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)
        decided = created + 2 * DAY
        with tenant_context(self.tenant.id):
            first = request.approvals.alive().get(level=1)
            LeaveApproval.objects.filter(pk=first.pk).update(
                decided_at=timezone.make_aware(datetime.datetime.combine(decided, datetime.time(9)))
            )
            second_id = request.approvals.alive().get(level=2).pk

        # Day 3 since creation, but the second step only became current on day 2.
        self.assertEqual(self.due_on(created + 3 * DAY), [])
        self.assertEqual(self.due_on(decided + 3 * DAY), [second_id])

    def test_coverage_notice_once_on_start_day(self) -> None:
        manager_user = self.make_user()
        with tenant_context(self.tenant.id):
            manager = self.make_staff(manager_user)
            self.staff.reports_to = manager
            self.staff.save(update_fields=["reports_to", "updated_at"])
        self.set_chain(ANY)
        request = self.submitted()
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)
        start = self.reload(request.pk).start_date

        with tenant_context(self.tenant.id):
            self.assertEqual([r.pk for r in reminders.coverage_today(start)], [request.pk])
            self.assertEqual(reminders.coverage_today(start - DAY), [])
            self.assertEqual(reminders.coverage_today(start + DAY), [])
        first = reminders.send_coverage_notices(tenant_id=self.tenant.id, today=start)
        again = reminders.send_coverage_notices(tenant_id=self.tenant.id, today=start)

        self.assertEqual((first, again), (2, 0))
        self.assertEqual(self.notified(LEAVE_COVERAGE), {manager_user.pk, self.admin_user.pk})


class IdempotencyTests(ReminderTestCase):
    def test_escalation_not_repeated_but_day_6_follows_day_3(self) -> None:
        self.set_chain(ANY)
        created = self.created_on(self.submitted())

        first = reminders.send_escalations(tenant_id=self.tenant.id, today=created + 3 * DAY)
        again = reminders.send_escalations(tenant_id=self.tenant.id, today=created + 3 * DAY)
        later = reminders.send_escalations(tenant_id=self.tenant.id, today=created + 6 * DAY)

        self.assertGreater(first, 0)
        self.assertEqual(again, 0)
        self.assertEqual(later, first)


class RecipientTests(ReminderTestCase):
    def test_on_behalf_submitter_and_subject_never_notified(self) -> None:
        self.set_chain(ANY)
        manager_user = self.make_user()
        with tenant_context(self.tenant.id):
            self.staff.reports_to = self.make_staff(manager_user)
            self.staff.save(update_fields=["reports_to", "updated_at"])
        # HR files for the staff member, so HR is the submitter and also holds `hr_staff`.
        self.submit(self.hr, staff_id=str(self.staff.pk))
        grant_default_role(self.hr, HR_STAFF)
        with tenant_context(self.tenant.id):
            request = LeaveRequest.objects.get()
        self.assertEqual(request.submitted_by, self.hr.pk)
        created = self.created_on(request)

        reminders.send_escalations(tenant_id=self.tenant.id, today=created + 3 * DAY)
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)
        reminders.send_coverage_notices(
            tenant_id=self.tenant.id, today=self.reload(request.pk).start_date
        )

        for event_key in (LEAVE_ESCALATION, LEAVE_COVERAGE):
            told = self.notified(event_key)
            self.assertTrue(told, event_key)
            self.assertFalse({self.hr.pk, self.user.pk} & told, event_key)


class BeatGateTests(ReminderTestCase):
    def run_beat(self, *, escalation_day, coverage_day) -> None:
        send_escalations = reminders.send_escalations
        send_coverage = reminders.send_coverage_notices
        with (
            mock.patch.object(
                reminders,
                "send_escalations",
                side_effect=lambda *, tenant_id: send_escalations(
                    tenant_id=tenant_id, today=escalation_day
                ),
            ),
            mock.patch.object(
                reminders,
                "send_coverage_notices",
                side_effect=lambda *, tenant_id: send_coverage(
                    tenant_id=tenant_id, today=coverage_day
                ),
            ),
        ):
            tasks.remind_pending_leave()
            tasks.notify_leave_coverage()

    def setup_due_work(self):
        self.set_chain(ANY)
        approved = self.submitted()
        self.assertEqual(self.act(self.approver, approved, "approve").status_code, 200)
        other_user = self.make_user("hr.leave-request.create")
        self.make_staff(other_user)
        pending = self.submitted(other_user, start=self.reload(approved.pk).start_date)
        return (
            self.created_on(pending) + 3 * DAY,
            self.reload(approved.pk).start_date,
        )

    def test_beat_tasks_send_nothing_for_a_school_with_hr_off(self) -> None:
        escalation_day, coverage_day = self.setup_due_work()
        invalidate_feature_cache()

        self.run_beat(escalation_day=escalation_day, coverage_day=coverage_day)
        self.assertTrue(self.notified(LEAVE_ESCALATION))  # control: both are due with hr on
        self.assertTrue(self.notified(LEAVE_COVERAGE))
        with tenant_context(self.tenant.id):
            Notification.objects.all().delete()

        disable_feature(self.tenant, "module.hr")
        invalidate_feature_cache()
        self.run_beat(escalation_day=escalation_day, coverage_day=coverage_day)

        self.assertEqual(self.notified(LEAVE_ESCALATION), set())
        self.assertEqual(self.notified(LEAVE_COVERAGE), set())
