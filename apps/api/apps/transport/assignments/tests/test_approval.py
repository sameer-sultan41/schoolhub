"""Rides that need approving, and assigning many students at once (transport.md §20)."""

from __future__ import annotations

from apps.school_organization.models import AcademicSession, SessionStatus
from apps.transport.assignments.services import BULK_ASSIGN_MAX
from apps.transport.models import AssignmentStatus, RouteStatus, StudentTransportAssignment
from apps.transport.tests.assignment_base import (
    APPROVE,
    DAY,
    MANAGER_KEYS,
    RIDES,
    VIEW,
    AssignmentTestCase,
)
from apps.transport.tests.factories import CampusFactory, authenticate
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class ApprovalTests(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*MANAGER_KEYS, APPROVE)

    def request_ride(self) -> StudentTransportAssignment:
        """A request the manager made while the school approves rides."""
        self.require_approval()
        response = self.assign(self.student())
        self.assertEqual(response.status_code, 201, response.json())
        with tenant_context(self.tenant.id):
            return StudentTransportAssignment.objects.get(pk=response.json()["data"]["id"])

    def test_approval_off_is_active_at_once(self) -> None:
        body = self.assign(self.student()).json()["data"]

        self.assertEqual(body["status"], "active")
        self.assertIsNotNone(body["activated_at"])

    def test_approval_on_is_pending_and_holds_seat(self) -> None:
        self.full_line(capacity=1)

        ride = self.request_ride()

        self.assertEqual((ride.status, ride.activated_at), (AssignmentStatus.PENDING, None))
        self.assert_refused(self.assign(self.student()), 422, "route_id")

    def test_creator_cannot_approve_own(self) -> None:
        ride = self.request_ride()

        for action in ("approve", "reject"):
            with self.subTest(action=action):
                self.assertEqual(self.act(ride, action).status_code, 403)
        self.assertEqual(self.reload(ride).status, AssignmentStatus.PENDING)

    def test_an_approver_activates_the_ride(self) -> None:
        ride = self.request_ride()
        approver = self.sign_in(VIEW, APPROVE)
        # The queue an approver works from.
        self.assertEqual(self.listed(RIDES, status="pending"), [str(ride.pk)])

        response = self.act(ride, "approve", note="Fine")

        self.assertEqual(response.status_code, 200, response.json())
        ride = self.reload(ride)
        self.assertEqual((ride.status, ride.decided_by), (AssignmentStatus.ACTIVE, approver.pk))
        self.assertEqual(ride.decision_note, "Fine")
        self.assertIsNotNone(ride.activated_at)
        self.assertTrue(AuditLog.objects.filter(resource_id=ride.pk, action="approve").exists())
        self.assertEqual(self.act(ride, "reject").status_code, 409)

    def test_the_manager_role_alone_cannot_approve(self) -> None:
        ride = self.request_ride()
        self.sign_in(*MANAGER_KEYS)

        self.assertEqual(self.act(ride, "approve").status_code, 403)

    def test_an_approver_of_another_campus_does_not_find_the_request(self) -> None:
        with tenant_context(self.tenant.id):
            theirs = CampusFactory(tenant=self.tenant)
        ride = self.ride(route=self.route(campus=theirs), status=AssignmentStatus.PENDING)
        self.sign_in(VIEW, APPROVE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        self.assertEqual(self.act(ride, "approve").status_code, 404)

    def test_a_request_in_a_closed_session_can_only_be_rejected(self) -> None:
        ride = self.request_ride()
        with tenant_context(self.tenant.id):
            AcademicSession.objects.filter(pk=self.session.pk).update(status=SessionStatus.CLOSED)
        self.sign_in(VIEW, APPROVE)

        self.assertEqual(self.act(ride, "approve").status_code, 422)
        self.assertEqual(self.act(ride, "reject").status_code, 200)

    def test_rejected_frees_the_seat(self) -> None:
        self.full_line(capacity=1)
        ride = self.request_ride()
        self.sign_in(VIEW, APPROVE)
        self.assertEqual(self.act(ride, "reject", note="Too far").status_code, 200)
        authenticate(self.client, self.user)

        self.assertEqual(self.assign(self.student()).status_code, 201)
        ride = self.reload(ride)
        self.assertEqual((ride.status, ride.activated_at), (AssignmentStatus.REJECTED, None))

    def test_turning_approval_off_leaves_pending_rows_decidable(self) -> None:
        ride = self.request_ride()
        self.require_approval(on=False)
        self.assertEqual(self.reload(ride).status, AssignmentStatus.PENDING)
        self.sign_in(VIEW, APPROVE)

        self.assertEqual(self.act(ride, "approve").json()["data"]["status"], "active")

    def test_replacing_a_request_rejects_it(self) -> None:
        ride = self.request_ride()

        # The same start date is fine: nothing was ridden yet.
        response = self.assign(ride.student, replace=True)

        self.assertEqual(response.status_code, 201, response.json())
        self.assertEqual(self.reload(ride).status, AssignmentStatus.REJECTED)


class BulkAssignTests(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*MANAGER_KEYS)

    def outcomes(self, response) -> dict[str, tuple[str, str | None]]:
        self.assertEqual(response.status_code, 200, response.content)
        return {
            row["student_id"]: (row["outcome"], row["code"])
            for row in response.json()["data"]["results"]
        }

    def test_bulk_stops_at_capacity_and_reports_each(self) -> None:
        self.full_line(capacity=2)
        riding = self.student()
        self.ride(riding, self.route())
        unenrolled = self.student(enrolled=False)
        # Seats go in id order, whatever order the request lists the students in.
        one, two, third = sorted((self.student() for _ in range(3)), key=lambda row: row.pk)

        outcomes = self.outcomes(self.bulk(third, riding, two, unenrolled, one))

        self.assertEqual(
            outcomes,
            {
                str(one.pk): ("assigned", None),
                str(two.pk): ("assigned", None),
                str(third.pk): ("refused", "route_full"),
                str(riding.pk): ("refused", "already_riding"),
                str(unenrolled.pk): ("refused", "not_enrolled"),
            },
        )
        ride = self.rides_of(one)[0]
        self.assertTrue(AuditLog.objects.filter(resource_id=ride.pk, action="assign").exists())
        self.assertEqual(self.rides_of(third), [])

    def test_a_refused_replacement_leaves_the_old_ride_running(self) -> None:
        self.full_line(capacity=1)
        self.ride()
        student = self.student()
        old = self.ride(student, self.route())

        outcomes = self.outcomes(self.bulk(student, replace=True))

        self.assertEqual(outcomes, {str(student.pk): ("refused", "route_full")})
        old = self.reload(old)
        self.assertEqual((old.status, old.end_date), (AssignmentStatus.ACTIVE, None))

    def test_students_out_of_reach_are_not_found(self) -> None:
        with tenant_context(self.tenant.id):
            theirs = CampusFactory(tenant=self.tenant)
        mine, other = self.student(), self.student(campus=theirs)
        route = self.route(campus=self.campus)
        stop = self.stop(route)
        self.sign_in(*MANAGER_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        outcomes = self.outcomes(self.bulk(mine, other, route_id=route.pk, pickup_stop_id=stop.pk))

        self.assertEqual(
            outcomes, {str(mine.pk): ("assigned", None), str(other.pk): ("not_found", None)}
        )

    def test_a_shared_fault_refuses_the_whole_request(self) -> None:
        student = self.student()
        outside = self.session.end_date + DAY
        self.assert_refused(self.bulk(student, start_date=outside), 422, "start_date")
        with tenant_context(self.tenant.id):
            type(self.line).objects.filter(pk=self.line.pk).update(status=RouteStatus.INACTIVE)

        self.assert_refused(self.bulk(student), 422, "route_id")
        self.assertEqual(self.rides_of(student), [])

    def test_the_list_is_capped(self) -> None:
        response = self.bulk(*[self.student(enrolled=False)] * (BULK_ASSIGN_MAX + 1))

        self.assertEqual(response.status_code, 400)

    def test_with_approval_on_bulk_makes_requests(self) -> None:
        self.require_approval()
        student = self.student()

        self.assertEqual(self.outcomes(self.bulk(student))[str(student.pk)], ("assigned", None))
        self.assertEqual(self.rides_of(student)[0].status, AssignmentStatus.PENDING)
