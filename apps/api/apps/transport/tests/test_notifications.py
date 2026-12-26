"""Who is told about a ride or a route change, and when (transport.md §12)."""

from __future__ import annotations

from unittest import mock

from apps.student_management.models import Student
from apps.student_management.tests.portal_helpers import linked_guardian, portal_account
from apps.transport.models import AssignmentStatus
from apps.transport.recipients import rider_recipients
from apps.transport.tasks import send_ride_confirmations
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

        self.assertEqual(self.told(ROUTE_CHANGED), sorted([self.parent.pk, their_parent.pk]))

    def test_a_parent_of_two_riders_is_told_once(self) -> None:
        sibling = self.student()
        both = self.guardian_of(self.child, sibling)
        self.ride(sibling)

        self.patch(self.stop_url, drop_time="14:00")

        self.assertEqual(self.told(ROUTE_CHANGED), sorted([self.parent.pk, both.pk]))

    def test_rename_only_edit_sends_nothing(self) -> None:
        self.patch(self.stop_url, pickup_time="07:45")
        self.assertEqual(self.told(ROUTE_CHANGED), [self.parent.pk])

        # The form sends every field back; only the name differs.
        self.patch(self.stop_url, name="Main gate", pickup_time="07:45", fee_amount="900.00")
        self.patch(self.url, name="Blue line", shift=self.reload(self.line).shift)

        self.assertEqual(self.told(ROUTE_CHANGED), [self.parent.pk])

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
                self.assertEqual(self.told(ROUTE_CHANGED), [self.parent.pk] * sent)
