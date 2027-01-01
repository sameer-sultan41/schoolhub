"""Who is told about a ride or a route change, and when (transport.md §12)."""

from __future__ import annotations

import datetime
from unittest import mock

from django.utils import timezone

from apps.student_management.models import Student
from apps.student_management.tests.portal_helpers import linked_guardian, portal_account
from apps.transport.models import AssignmentStatus, Route
from apps.transport.notifications import ROUTE_NOTICE_QUIET, route_changed
from apps.transport.recipients import rider_recipients
from apps.transport.tasks import send_ride_confirmations, send_route_change_notices
from apps.transport.tests.assignment_base import (
    APPROVE,
    DAY,
    MANAGER_KEYS,
    RIDES,
    VIEW,
    AssignmentTestCase,
)
from apps.transport.tests.route_base import ROUTES
from core.notifications.models import Notification
from core.tenancy.context import tenant_context

CONFIRMED = "transport.assignment-confirmed"
ENDED = "transport.assignment-ended"
ROUTE_CHANGED = "transport.route-changed"


class NoticeTestCase(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*MANAGER_KEYS)
        self.child = self.student()
        self.parent = self.guardian_of(self.child)

    def guardian_of(self, *students: Student, active: bool = True, **link):
        with tenant_context(self.tenant.id):
            guardian = linked_guardian(self.tenant, *students, **link)
            return portal_account(guardian, active=active)

    def told(self, event_key: str) -> list:
        with tenant_context(self.tenant.id):
            rows = Notification.objects.filter(event_key=event_key)
            return sorted(rows.values_list("user_id", flat=True))

    def send(self, call, status_code: int = 200):
        with self.captureOnCommitCallbacks(execute=True):
            response = call()
        self.assertEqual(response.status_code, status_code, response.content)
        return response


class AssignmentNoticeTests(NoticeTestCase):
    def test_the_family_is_told_once_the_ride_is_active(self) -> None:
        with tenant_context(self.tenant.id):
            pupil = portal_account(self.child)

        self.send(lambda: self.assign(self.child), 201)

        self.assertEqual(self.told(CONFIRMED), sorted([self.parent.pk, pupil.pk]))
        with tenant_context(self.tenant.id):
            notice = Notification.objects.filter(event_key=CONFIRMED).first()
        self.assertIn(self.child.first_name, notice.body)
        self.assertIn("Gate", notice.body)

    def test_a_request_is_announced_only_when_approved(self) -> None:
        self.require_approval()
        self.send(lambda: self.assign(self.child), 201)
        self.assertEqual(self.told(CONFIRMED), [])
        ride = self.rides_of(self.child)[0]
        self.sign_in(VIEW, APPROVE)

        self.send(lambda: self.act(ride, "approve"))

        self.assertEqual(self.told(CONFIRMED), [self.parent.pk])

    def test_bulk_tells_each_family(self) -> None:
        other = self.student()
        second = self.guardian_of(other)

        self.send(lambda: self.bulk(self.child, other))

        self.assertEqual(self.told(CONFIRMED), sorted([self.parent.pk, second.pk]))

    def test_a_repeated_delivery_tells_nobody_twice(self) -> None:
        self.send(lambda: self.assign(self.child), 201)
        ride = self.rides_of(self.child)[0]

        with self.captureOnCommitCallbacks(execute=True):
            send_ride_confirmations.delay(
                tenant_id=str(self.tenant.id), assignment_ids=[str(ride.pk)]
            )

        self.assertEqual(self.told(CONFIRMED), [self.parent.pk])

    def test_a_ride_gone_before_the_worker_runs_is_not_confirmed(self) -> None:
        other = self.student()
        self.guardian_of(other)
        # Outside `send`, the queued confirmations never run.
        self.assertEqual(self.bulk(self.child, other).status_code, 200)
        ended, deleted = self.rides_of(self.child)[0], self.rides_of(other)[0]
        self.assertEqual(self.end(ended, self.today).status_code, 200)
        self.assertEqual(self.client.delete(f"{RIDES}/{deleted.pk}").status_code, 204)

        send_ride_confirmations.delay(
            tenant_id=str(self.tenant.id), assignment_ids=[str(ended.pk), str(deleted.pk)]
        )

        self.assertEqual(self.told(CONFIRMED), [])

    def test_ending_a_ride_tells_the_family(self) -> None:
        ride = self.ride(self.child)

        self.send(lambda: self.end(ride, self.today + DAY))

        self.assertEqual(self.told(ENDED), [self.parent.pk])

    def test_guardian_without_portal_access_not_notified(self) -> None:
        self.guardian_of(self.child, has_portal_access=False)
        self.guardian_of(self.child, receives_communications=False)
        self.guardian_of(self.child, active=False)

        self.send(lambda: self.assign(self.child), 201)

        self.assertEqual(self.told(CONFIRMED), [self.parent.pk])

    def test_recipients_are_read_in_one_query(self) -> None:
        other = self.student()

        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            found = rider_recipients(student_ids=[self.child.pk, other.pk])

        self.assertEqual([person.user_id for person in found[self.child.pk]], [self.parent.pk])
        self.assertEqual(found[other.pk], [])

    def test_notice_failure_does_not_undo_assignment(self) -> None:
        with mock.patch("apps.transport.notifications.notify", side_effect=RuntimeError) as sent:
            self.send(lambda: self.assign(self.child), 201)

        sent.assert_called_once()
        self.assertEqual(self.rides_of(self.child)[0].status, AssignmentStatus.ACTIVE)


class RouteNoticeTests(NoticeTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.ride(self.child)
        elsewhere = self.student()
        self.guardian_of(elsewhere)
        self.ride(elsewhere, self.route())
        self.url = f"{ROUTES}/{self.line.pk}"
        self.stop_url = f"{self.url}/route-stops/{self.gate.pk}"

    def patch(self, url: str, **fields):
        return self.send(lambda: self.client.patch(url, fields, format="json"))

    def queued_task(self, *, after: datetime.timedelta = ROUTE_NOTICE_QUIET) -> None:
        """Run what a change queued, this long from now."""
        now = timezone.now() + after
        with (
            mock.patch("django.utils.timezone.now", return_value=now),
            self.captureOnCommitCallbacks(execute=True),
        ):
            send_route_change_notices.delay(
                tenant_id=str(self.tenant.id), route_id=str(self.line.pk)
            )

    def bodies(self, user) -> list[str]:
        with tenant_context(self.tenant.id):
            notices = Notification.objects.filter(event_key=ROUTE_CHANGED, user_id=user.pk)
            return list(notices.values_list("body", flat=True))

    def named(self, name: str, **fields) -> Student:
        return self.student(first_name=name, **fields)

    def test_stop_time_change_notifies_only_that_routes_riders(self) -> None:
        ended = {"status": AssignmentStatus.ENDED, "end_date": self.today - DAY}
        for fields in ({"status": AssignmentStatus.PENDING}, ended):
            not_riding = self.student()
            self.guardian_of(not_riding)
            self.ride(not_riding, **fields)
        starting_later = self.student()
        their_parent = self.guardian_of(starting_later)
        self.ride(starting_later, start_date=self.today + 20 * DAY)

        self.patch(self.stop_url, pickup_time="07:45")
        self.queued_task()

        self.assertEqual(self.told(ROUTE_CHANGED), sorted([self.parent.pk, their_parent.pk]))

    def test_ten_edits_send_one_notice_with_the_last_time(self) -> None:
        for minute in range(10):
            # Each commit also runs its own queued task, which finds the mark not due.
            self.patch(self.stop_url, pickup_time=f"07:{40 + minute}")
        self.assertEqual(self.told(ROUTE_CHANGED), [])

        for _ in range(10):
            self.queued_task()

        (body,) = self.bodies(self.parent)
        self.assertIn("pickup Gate, 07:49", body)

    def test_an_edit_in_the_quiet_period_starts_it_again(self) -> None:
        ten = datetime.timedelta(minutes=10)
        started = timezone.now()
        for at in (started, started + ten):
            with (
                mock.patch("django.utils.timezone.now", return_value=at),
                tenant_context(self.tenant.id),
            ):
                route_changed(tenant_id=self.tenant.pk, route_id=self.line.pk)

        # The first change's task, then the second's.
        self.queued_task(after=ROUTE_NOTICE_QUIET + datetime.timedelta(minutes=1))
        self.assertEqual(self.told(ROUTE_CHANGED), [])
        self.queued_task(after=ROUTE_NOTICE_QUIET + ten)
        self.assertEqual(self.told(ROUTE_CHANGED), [self.parent.pk])

    def test_a_change_queues_its_task_for_the_end_of_the_quiet_period(self) -> None:
        with mock.patch.object(send_route_change_notices, "apply_async") as queue:
            self.patch(self.stop_url, pickup_time="07:45")

        queue.assert_called_once_with(
            kwargs={"tenant_id": str(self.tenant.pk), "route_id": str(self.line.pk)},
            eta=self.reload(self.line).families_notice_due_at,
        )

    def test_a_parent_reads_the_stops_of_their_own_riders_only(self) -> None:
        market = self.stop(self.line, name="Market", pickup_time=datetime.time(7, 30))
        ali, sara = self.named("Ali"), self.named("Sara")
        both, only_sara = self.guardian_of(ali, sara), self.guardian_of(sara)
        self.ride(ali, pickup_stop=market)
        self.ride(sara, pickup_stop=self.gate, drop_stop=market)

        self.patch(self.stop_url, pickup_time="07:45", drop_time="14:00")
        self.queued_task()

        changed = f"The stops or times of {self.line.name} have changed. "
        about_ali = "Ali: pickup Market, 07:30; drop Market, not set yet."
        about_sara = "Sara: pickup Gate, 07:45; drop Market, not set yet."
        self.assertEqual(self.bodies(both), [f"{changed}{about_ali} {about_sara}"])
        self.assertEqual(self.bodies(only_sara), [f"{changed}{about_sara}"])

    def test_a_ride_from_new_stops_later_is_listed_with_its_first_day(self) -> None:
        ali = self.named("Ali")
        parent = self.guardian_of(ali)
        market = self.stop(self.line, name="Market")
        first_day = self.today + 20 * DAY
        ends = {"status": AssignmentStatus.ENDED, "end_date": first_day - DAY}
        self.ride(ali, **ends)
        self.ride(ali, pickup_stop=market, start_date=first_day)

        self.patch(self.stop_url, pickup_time="07:45", drop_time="14:00")
        self.queued_task()

        (body,) = self.bodies(parent)
        self.assertIn("Ali: pickup Gate, 07:45; drop Gate, 14:00.", body)
        self.assertIn(f"Ali (from {first_day.isoformat()}): pickup Market, not set yet;", body)

    def test_a_morning_only_route_gives_no_drop_time(self) -> None:
        self.patch(self.stop_url, pickup_time="07:45", drop_time="14:00")
        self.patch(self.url, shift="morning")
        self.queued_task()

        (body,) = self.bodies(self.parent)
        self.assertIn("pickup Gate, 07:45; no afternoon run.", body)
        self.assertNotIn("14:00", body)

    def test_a_failed_notice_leaves_the_mark_for_the_next_try(self) -> None:
        self.patch(self.stop_url, pickup_time="07:45")

        with mock.patch("apps.transport.notifications.notify", side_effect=RuntimeError) as sent:
            self.queued_task()
        sent.assert_called_once()
        self.assertIsNotNone(self.reload(self.line).families_notice_due_at)

        self.queued_task()
        self.assertEqual(self.told(ROUTE_CHANGED), [self.parent.pk])
        self.assertIsNone(self.reload(self.line).families_notice_due_at)

    def test_rename_only_edit_sends_nothing(self) -> None:
        self.patch(self.stop_url, pickup_time="07:45")
        self.queued_task()
        self.assertEqual(self.told(ROUTE_CHANGED), [self.parent.pk])

        # The form sends every field back; only the name differs.
        self.patch(self.stop_url, name="Main gate", pickup_time="07:45", fee_amount="900.00")
        self.patch(self.url, name="Blue line", shift=self.reload(self.line).shift)

        self.assertIsNone(self.reload(self.line).families_notice_due_at)

    def test_a_shift_or_stop_list_change_is_announced(self) -> None:
        spare = self.stop(self.line, name="Spare")
        add = {"name": "New"}
        order = {"stop_ids": [str(spare.pk), str(self.gate.pk)]}
        stops = f"{self.url}/route-stops"
        changes = (
            (lambda: self.client.post(f"{self.url}:reorder-stops", order, format="json"), 200),
            (lambda: self.client.delete(f"{stops}/{spare.pk}"), 204),
            (lambda: self.client.post(stops, add, format="json"), 201),
            (lambda: self.client.patch(self.url, {"shift": "morning"}, format="json"), 200),
        )
        for sent, (change, code) in enumerate(changes, start=1):
            with self.subTest(change=sent):
                self.send(change, code)
                self.queued_task()
                self.assertEqual(self.told(ROUTE_CHANGED), [self.parent.pk] * sent)

    def test_a_route_nobody_rides_clears_its_mark_and_tells_nobody(self) -> None:
        empty = self.route()
        with tenant_context(self.tenant.id):
            past = timezone.now() - datetime.timedelta(minutes=1)
            Route.objects.filter(pk=empty.pk).update(families_notice_due_at=past)

        send_route_change_notices.delay(tenant_id=str(self.tenant.id), route_id=str(empty.pk))

        self.assertIsNone(self.reload(empty).families_notice_due_at)
        self.assertEqual(self.told(ROUTE_CHANGED), [])
