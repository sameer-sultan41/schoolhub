"""Escalation and coverage notices (hr-leave.md §12, PR C task C1)."""

from __future__ import annotations

import datetime
from unittest import mock

from django.db import connection
from django.utils import timezone

from apps.attendance.models import LeaveApproval, LeaveRequest
from apps.hr_leave import notifications, reminders, tasks
from apps.hr_leave.leave_requests.services import MANAGE_KEY
from apps.hr_leave.leave_requests.tests.base import StaffLeaveAPITestCase
from apps.hr_leave.notifications import LEAVE_COVERAGE, LEAVE_ESCALATION
from apps.hr_leave.tests.base import KARACHI
from apps.hr_leave.tests.factories import CampusFactory, disable_feature
from apps.school_organization.tests.factories import grant_default_role
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.features import invalidate_feature_cache
from core.tenancy.models import Tenant

ANY = {"kind": "any"}
DAY = datetime.timedelta(days=1)


class ReminderTestCase(StaffLeaveAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.hr_user = self.make_user()
        self.admin_user = self.make_user()
        grant_default_role(self.hr_user, "hr_staff")
        grant_default_role(self.admin_user, "school_admin")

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
            zone = Tenant.objects.get(pk=self.tenant.pk).zone
            return [step.pk for step in reminders.due_escalations(day, zone)]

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

    def test_wait_counts_from_the_school_date_of_the_previous_decision(self) -> None:
        """22:00 UTC is 03:00 the next day in Karachi: the second step became current then."""
        self.set_chain(ANY, ANY)
        self.make_user("hr.leave-request.approve", "hr.leave-request.create")  # step 2 decider
        request = self.submitted()
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)
        decided = self.created_on(request) + 2 * DAY
        Tenant.objects.filter(pk=self.tenant.pk).update(timezone=str(KARACHI))
        with tenant_context(self.tenant.id):
            first = request.approvals.alive().get(level=1)
            LeaveApproval.objects.filter(pk=first.pk).update(
                decided_at=datetime.datetime.combine(decided, datetime.time(22), datetime.UTC)
            )
            second_id = request.approvals.alive().get(level=2).pk

        self.assertEqual(self.due_on(decided + 3 * DAY), [])
        self.assertEqual(self.due_on(decided + 4 * DAY), [second_id])

    def test_escalation_without_today_counts_on_the_school_date(self) -> None:
        """At 02:00 on day 3 in Karachi it is still day 2 in UTC; the school's date decides."""
        self.set_chain(ANY)
        request = self.submitted()
        created = self.created_on(request)
        with tenant_context(self.tenant.id):  # 17:00 in Karachi, the same date
            LeaveRequest.objects.filter(pk=request.pk).update(
                created_at=datetime.datetime.combine(created, datetime.time(12), datetime.UTC)
            )

        due = datetime.datetime.combine(created + 3 * DAY, datetime.time(2), KARACHI)
        with self.school_clock(due):
            sent = reminders.send_escalations(tenant_id=self.tenant.id)

        self.assertGreater(sent, 0)
        self.assertEqual(sent, len(self.notified(LEAVE_ESCALATION)))

    def test_coverage_is_sent_on_the_school_start_date(self) -> None:
        """At 02:00 on the start day in Karachi it is still the day before in UTC."""
        self.set_chain(ANY)
        request = self.submitted()
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)
        start = self.reload(request.pk).start_date

        with self.school_clock(datetime.datetime.combine(start, datetime.time(2), KARACHI)):
            sent = reminders.send_coverage_notices(tenant_id=self.tenant.id)

        self.assertGreater(sent, 0)
        self.assertEqual(sent, len(self.notified(LEAVE_COVERAGE)))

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

        # The manager, plus every `hr.leave-request.manage` holder whose scope reaches the campus.
        expected = {manager_user.pk, self.hr.pk, self.hr_user.pk, self.admin_user.pk}
        self.assertEqual((first, again), (len(expected), 0))
        self.assertEqual(self.notified(LEAVE_COVERAGE), expected)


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


class FailureTests(ReminderTestCase):
    def two_starting_together(self) -> tuple[LeaveRequest, LeaveRequest, datetime.date]:
        """Two approved requests by different staff, both starting on the returned date."""
        self.set_chain(ANY)
        first = self.submitted()
        self.assertEqual(self.act(self.approver, first, "approve").status_code, 200)
        start = self.reload(first.pk).start_date
        other_user = self.make_user("hr.leave-request.create")
        self.make_staff(other_user)
        second = self.submitted(other_user, start=start)
        self.assertEqual(self.act(self.approver, second, "approve").status_code, 200)
        return first, second, start

    def coverage_sources(self) -> set:
        with tenant_context(self.tenant.id):
            return set(
                Notification.objects.filter(event_key=LEAVE_COVERAGE).values_list(
                    "source_id", flat=True
                )
            )

    def test_a_failing_notice_rolls_back_alone_and_the_sweep_goes_on(self) -> None:
        """A real database error (L140) on the first notice; the second is still sent."""
        first, second, start = self.two_starting_together()
        notify = notifications.notify_leave_coverage
        calls = []

        def first_fails(**kwargs):
            calls.append(kwargs["request"].pk)
            if len(calls) == 1:
                with connection.cursor() as cursor:
                    cursor.execute("SELECT 1/0")
            return notify(**kwargs)

        with (
            mock.patch.object(notifications, "notify_leave_coverage", side_effect=first_fails),
            self.assertLogs("apps.hr_leave.reminders", "ERROR") as logs,
        ):
            sent = reminders.send_coverage_notices(tenant_id=self.tenant.id, today=start)

        self.assertEqual(calls, [first.pk, second.pk])
        self.assertIn(str(first.pk), logs.output[0])
        self.assertIn(str(self.tenant.id), logs.output[0])
        self.assertGreater(sent, 0)
        self.assertEqual(sent, len(self.notified(LEAVE_COVERAGE)))
        self.assertEqual(self.coverage_sources(), {second.pk})

    def test_a_notice_failing_after_its_rows_are_written_keeps_the_earlier_one(self) -> None:
        """The second notice writes its rows, then hits a real error (L140): only it rolls back."""
        first, second, start = self.two_starting_together()
        notify = notifications.notify_leave_coverage
        written = []

        def second_fails_after_writing(**kwargs):
            written.append(notify(**kwargs))
            if len(written) == 2:
                with connection.cursor() as cursor:
                    cursor.execute("SELECT 1/0")
            return written[-1]

        with (
            mock.patch.object(
                notifications, "notify_leave_coverage", side_effect=second_fails_after_writing
            ),
            self.assertLogs("apps.hr_leave.reminders", "ERROR") as logs,
        ):
            sent = reminders.send_coverage_notices(tenant_id=self.tenant.id, today=start)

        self.assertEqual(len(written), 2)
        self.assertGreater(written[1], 0)  # the failed notice had rows to roll back
        self.assertIn(str(second.pk), logs.output[0])
        self.assertEqual(sent, written[0])
        self.assertEqual(self.coverage_sources(), {first.pk})


class RecipientTests(ReminderTestCase):
    def test_on_behalf_submitter_and_subject_never_notified(self) -> None:
        self.set_chain(ANY)
        manager_user = self.make_user()
        with tenant_context(self.tenant.id):
            self.staff.reports_to = self.make_staff(manager_user)
            self.staff.save(update_fields=["reports_to", "updated_at"])
        # HR files for the staff member, so HR is the submitter and also an HR recipient.
        self.submit(self.hr, staff_id=str(self.staff.pk))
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


class CampusScopeTests(ReminderTestCase):
    """Notice recipients pass the same campus check as the reader (hr_recipients)."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        # HR scoped to a campus the subject is not on, and HR with all-campus scope.
        self.elsewhere_hr = self.make_user(
            MANAGE_KEY, scope=RecordScope.CAMPUS, scope_ref=other_campus.pk
        )
        self.everywhere_hr = self.make_user(MANAGE_KEY)

    def test_escalation_skips_hr_scoped_to_another_campus(self) -> None:
        self.set_chain(ANY)
        created = self.created_on(self.submitted())

        reminders.send_escalations(tenant_id=self.tenant.id, today=created + 3 * DAY)

        told = self.notified(LEAVE_ESCALATION)
        self.assertIn(self.everywhere_hr.pk, told)
        self.assertNotIn(self.elsewhere_hr.pk, told)

    def test_coverage_skips_hr_scoped_to_another_campus(self) -> None:
        self.set_chain(ANY)
        request = self.submitted()
        self.assertEqual(self.act(self.approver, request, "approve").status_code, 200)

        reminders.send_coverage_notices(
            tenant_id=self.tenant.id, today=self.reload(request.pk).start_date
        )

        told = self.notified(LEAVE_COVERAGE)
        self.assertIn(self.everywhere_hr.pk, told)
        self.assertNotIn(self.elsewhere_hr.pk, told)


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

    def assert_beat_silent_with(self, feature: str) -> None:
        escalation_day, coverage_day = self.setup_due_work()
        invalidate_feature_cache()

        self.run_beat(escalation_day=escalation_day, coverage_day=coverage_day)
        self.assertTrue(self.notified(LEAVE_ESCALATION))  # control: both are due with both on
        self.assertTrue(self.notified(LEAVE_COVERAGE))
        with tenant_context(self.tenant.id):
            Notification.objects.all().delete()

        disable_feature(self.tenant, feature)
        invalidate_feature_cache()
        self.run_beat(escalation_day=escalation_day, coverage_day=coverage_day)

        self.assertEqual(self.notified(LEAVE_ESCALATION), set())
        self.assertEqual(self.notified(LEAVE_COVERAGE), set())

    def test_beat_tasks_send_nothing_for_a_school_with_hr_off(self) -> None:
        self.assert_beat_silent_with("module.hr")

    def test_beat_tasks_send_nothing_for_a_school_with_attendance_off(self) -> None:
        self.assert_beat_silent_with("module.attendance")
