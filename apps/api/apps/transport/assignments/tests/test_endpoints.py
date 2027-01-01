"""Assigning, ending and deleting rides (transport.md §5.4, §11, §16)."""

from __future__ import annotations

import re
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.school_organization.models import AcademicSession, SessionStatus
from apps.school_organization.tests.factories import AcademicSessionFactory
from apps.student_management.models import EnrollmentStatus, StudentEnrollment, StudentStatus
from apps.student_management.tests.factories import StudentFactory
from apps.student_management.tests.portal_helpers import linked_guardian, portal_account
from apps.transport.assignments import services
from apps.transport.assignments.exit import end_on_exit
from apps.transport.assignments.riders import riding_on, route_rider_counts
from apps.transport.models import AssignmentStatus, RouteStatus, StudentTransportAssignment
from apps.transport.tests.assignment_base import (
    APPROVE,
    ASSIGN,
    DAY,
    MANAGER_KEYS,
    RIDES,
    STUDENT_VIEW,
    VIEW,
    AssignmentTestCase,
)
from apps.transport.tests.factories import (
    CampusFactory,
    RouteFactory,
    RouteStopFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
)
from apps.transport.tests.route_base import ROUTES, UPDATE, locked_tables
from apps.transport.tests.route_base import VIEW as ROUTE_VIEW
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.locks import AdvisoryLockNamespace

STUDENTS, ROUTES_TABLE, VEHICLES_TABLE = "students", "routes", "vehicles"
RIDES_TABLE = "student_transport_assignments"


class AssignTests(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*MANAGER_KEYS)

    def test_assign_puts_the_student_on_the_route(self) -> None:
        student = self.student()

        response = self.assign(student)

        self.assertEqual(response.status_code, 201, response.json())
        body = response.json()["data"]
        self.assertEqual(body["status"], "active")
        self.assertEqual((body["pickup_stop_name"], body["drop_stop_name"]), ("Gate", "Gate"))
        self.assertIsNotNone(body["activated_at"])
        self.assertTrue(AuditLog.objects.filter(resource_id=body["id"], action="assign").exists())

    def test_stop_must_belong_to_route(self) -> None:
        elsewhere = self.stop(self.route())
        removed = self.stop(self.line)
        with tenant_context(self.tenant.id):
            type(removed).objects.filter(pk=removed.pk).update(deleted_at=removed.created_at)
        student = self.student()

        for field in ("pickup_stop_id", "drop_stop_id"):
            for stop in (elsewhere, removed):
                with self.subTest(field=field, stop=stop.name):
                    self.assert_refused(self.assign(student, **{field: stop.pk}), 422, field)

    def test_start_must_fall_in_session(self) -> None:
        student = self.student()

        for start in (self.session.start_date - DAY, self.session.end_date + DAY):
            with self.subTest(start=start):
                self.assert_refused(self.assign(student, start_date=start), 422, "start_date")
        self.assertEqual(self.assign(student, start_date=self.session.end_date).status_code, 201)

    def test_a_closed_session_and_an_inactive_route_are_refused(self) -> None:
        student = self.student()
        with tenant_context(self.tenant.id):
            type(self.line).objects.filter(pk=self.line.pk).update(status=RouteStatus.INACTIVE)
        self.assert_refused(self.assign(student), 422, "route_id")
        with tenant_context(self.tenant.id):
            type(self.line).objects.filter(pk=self.line.pk).update(status=RouteStatus.ACTIVE)
            AcademicSession.objects.filter(pk=self.session.pk).update(status=SessionStatus.CLOSED)

        self.assert_refused(self.assign(student), 422)

    def test_second_open_ride_is_409(self) -> None:
        student = self.student()
        self.ride(student)

        self.assert_refused(self.assign(student), 409)
        self.assertEqual(len(self.rides_of(student)), 1)

    def test_replace_ends_previous_day_before(self) -> None:
        student = self.student()
        old = self.ride(student)
        other = self.route()
        stop = self.stop(other)

        response = self.assign(student, route_id=other.pk, pickup_stop_id=stop.pk, replace=True)

        self.assertEqual(response.status_code, 201, response.json())
        old = self.reload(old)
        self.assertEqual((old.status, old.end_date), (AssignmentStatus.ENDED, self.today - DAY))
        self.assertTrue(AuditLog.objects.filter(resource_id=old.pk, action="replace").exists())

    def test_replace_on_same_start_date_is_422(self) -> None:
        student = self.student()
        old = self.ride(student, start_date=self.today)

        self.assert_refused(self.assign(student, replace=True), 422, "start_date")
        self.assertEqual(self.reload(old).status, AssignmentStatus.ACTIVE)

    def test_replace_frees_the_students_own_seat(self) -> None:
        self.full_line(capacity=1)
        student = self.student()
        self.ride(student)

        self.assertEqual(self.assign(student, replace=True).status_code, 201)

    def test_new_ride_cannot_start_before_an_ended_one_is_over(self) -> None:
        student = self.student()
        self.ride(student, status=AssignmentStatus.ENDED, end_date=self.today + 5 * DAY)

        last_day = self.today + 5 * DAY
        self.assert_refused(self.assign(student, start_date=last_day), 422, "start_date")
        self.assertEqual(self.assign(student, start_date=last_day + DAY).status_code, 201)

    def test_replacing_a_ride_on_another_campus_route_is_409(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = self.route(campus=CampusFactory(tenant=self.tenant))
        mine = self.route(campus=self.campus)
        stop = self.stop(mine)
        student = self.student()
        old = self.ride(student, elsewhere)
        self.sign_in(*MANAGER_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        response = self.assign(student, route_id=mine.pk, pickup_stop_id=stop.pk, replace=True)

        self.assert_refused(response, 409)
        self.assertEqual(self.reload(old).status, AssignmentStatus.ACTIVE)

    def test_route_campus_must_match_student_campus(self) -> None:
        with tenant_context(self.tenant.id):
            theirs = CampusFactory(tenant=self.tenant)
        route = self.route(campus=self.campus)
        stop = self.stop(route)

        response = self.assign(
            self.student(campus=theirs), route_id=route.pk, pickup_stop_id=stop.pk
        )

        self.assert_refused(response, 422, "route_id")
        self.assertEqual(
            self.assign(self.student(), route_id=route.pk, pickup_stop_id=stop.pk).status_code, 201
        )
        # The base route has no campus: it takes anyone.
        self.assertEqual(self.assign(self.student(campus=theirs)).status_code, 201)

    def test_withdrawn_and_graduated_students_are_refused(self) -> None:
        withdrawn = self.student(status=StudentStatus.WITHDRAWN)
        graduated = self.student()
        with tenant_context(self.tenant.id):
            StudentEnrollment.objects.filter(student=graduated).update(
                status=EnrollmentStatus.GRADUATED
            )

        self.assert_refused(self.assign(withdrawn), 422)
        self.assert_refused(self.assign(graduated), 422, "academic_session_id")
        self.assert_refused(self.assign(self.student(enrolled=False)), 422, "academic_session_id")

    def test_student_outside_callers_scope_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            theirs = CampusFactory(tenant=self.tenant)
        route = self.route(campus=self.campus)
        stop = self.stop(route)
        self.sign_in(*MANAGER_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        body = {"route_id": route.pk, "pickup_stop_id": stop.pk}

        self.assertEqual(self.assign(self.student(campus=theirs), **body).status_code, 404)
        self.assertEqual(self.assign(self.student(), **body).status_code, 201)

    def test_campus_manager_cannot_fill_a_shared_route(self) -> None:
        self.sign_in(*MANAGER_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        self.assertEqual(self.assign(self.student()).status_code, 403)

    def test_assign_needs_its_own_key(self) -> None:
        ride = self.ride()
        self.sign_in(*(key for key in MANAGER_KEYS if key != ASSIGN), APPROVE)

        for response in (
            self.assign(self.student()),
            self.bulk(self.student()),
            self.end(ride, self.today),
            self.client.delete(f"{RIDES}/{ride.pk}"),
        ):
            self.assertEqual(response.status_code, 403)


class SeatTests(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*MANAGER_KEYS, "transport.vehicle.update")

    def test_ended_ride_with_future_end_still_holds_seat(self) -> None:
        self.full_line(capacity=1)
        last_day = self.today + 10 * DAY
        self.assertEqual(self.end(self.ride(), last_day).status_code, 200)

        self.assert_refused(self.assign(self.student(), start_date=last_day), 422, "route_id")
        self.assertEqual(self.assign(self.student(), start_date=last_day + DAY).status_code, 201)

    def test_a_later_ride_holds_its_seat_from_an_earlier_one(self) -> None:
        self.full_line(capacity=1)
        self.ride(start_date=self.today + 50 * DAY)

        self.assert_refused(self.assign(self.student()), 422, "route_id")

    def test_a_route_with_no_vehicle_has_no_cap(self) -> None:
        self.ride()

        self.assertEqual(self.assign(self.student()).status_code, 201)

    def test_rider_counts_are_the_busiest_day(self) -> None:
        with tenant_context(self.tenant.id):
            following = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=self.session.end_date + DAY,
                end_date=self.session.end_date + 300 * DAY,
            )
        self.ride()
        self.ride(status=AssignmentStatus.PENDING)
        self.ride(status=AssignmentStatus.REJECTED)
        self.ride(status=AssignmentStatus.ENDED, end_date=self.today - DAY)
        self.ride(academic_session=following, start_date=following.start_date)
        empty = self.route()

        with tenant_context(self.tenant.id), self.assertNumQueries(1):
            counts = route_rider_counts([self.line.pk, empty.pk], from_date=self.today)

        self.assertEqual(counts, {self.line.pk: 2, empty.pk: 0})
        listed = self.client.get(f"{ROUTES}/{self.line.pk}").json()["data"]
        self.assertEqual(listed["rider_count"], 2)

    def test_vehicle_capacity_cannot_drop_below_riders(self) -> None:
        self.full_line(capacity=5)
        self.ride()
        self.ride()
        url = f"/api/v1/vehicles/{self.line.vehicle_id}"

        refused = self.client.patch(url, {"capacity": 1}, format="json")

        self.assert_refused(refused, 422, "capacity")
        self.assertIn(self.line.name, refused.content.decode())
        self.assertEqual(self.client.patch(url, {"capacity": 2}, format="json").status_code, 200)

    def test_allocating_too_small_vehicle_refused(self) -> None:
        self.ride()
        self.ride()

        def allocate(capacity: int):
            vehicle = self.vehicle(capacity=capacity)
            return self.client.post(
                f"{ROUTES}/{self.line.pk}:allocate", {"vehicle_id": str(vehicle.pk)}, format="json"
            )

        self.assert_refused(allocate(1), 422, "vehicle_id")
        self.assertEqual(allocate(2).status_code, 200)

    def test_delete_stop_or_route_in_use_is_409(self) -> None:
        drop = self.stop(self.line, name="Drop")
        ride = self.ride(drop_stop=drop, start_date=self.today + DAY)
        route = f"{ROUTES}/{self.line.pk}"
        urls = (f"{route}/route-stops/{self.gate.pk}", f"{route}/route-stops/{drop.pk}", route)

        for url in urls:
            with self.subTest(url=url):
                self.assertEqual(self.client.delete(url).status_code, 409)
        self.assertEqual(self.client.delete(f"{RIDES}/{ride.pk}").status_code, 204)
        for url in urls:
            with self.subTest(freed=url):
                self.assertEqual(self.client.delete(url).status_code, 204)

    def test_a_route_with_riders_cannot_be_switched_off(self) -> None:
        url = f"{ROUTES}/{self.line.pk}"
        off = {"status": RouteStatus.INACTIVE.value}
        ride = self.ride(start_date=self.today + DAY)
        self.ride(status=AssignmentStatus.ENDED, end_date=self.today - DAY)

        refused = self.client.patch(url, off, format="json")
        renamed = self.client.patch(url, {"name": "Renamed"}, format="json")

        self.assertEqual(refused.status_code, 409, refused.content)
        self.assertEqual(renamed.status_code, 200, renamed.content)
        self.assertEqual(self.reload(self.line).status, RouteStatus.ACTIVE)
        self.assertEqual(self.client.delete(f"{RIDES}/{ride.pk}").status_code, 204)
        self.assertEqual(self.client.patch(url, off, format="json").status_code, 200)
        # An edit that sends the state it already has is not a new switch-off.
        self.ride(start_date=self.today + DAY)
        again = self.client.patch(url, {**off, "name": "Closed"}, format="json")
        self.assertEqual(again.status_code, 200, again.content)


class EndTests(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*MANAGER_KEYS)

    def test_end_before_start_refused(self) -> None:
        ride = self.ride()

        for on in (ride.start_date - DAY, self.session.end_date + DAY):
            with self.subTest(on=on):
                self.assert_refused(self.end(ride, on), 422, "end_date")
        self.assertEqual(self.reload(ride).status, AssignmentStatus.ACTIVE)

    def test_an_ended_ride_can_only_be_cut_shorter(self) -> None:
        ride = self.ride()
        self.assertEqual(self.end(ride, self.today + 9 * DAY).json()["data"]["status"], "ended")

        self.assertEqual(self.end(ride, self.today + 10 * DAY).status_code, 409)
        self.assertEqual(self.end(ride, self.today + 3 * DAY).status_code, 200)
        self.assertEqual(self.reload(ride).end_date, self.today + 3 * DAY)

    def test_a_request_is_not_ended_but_decided(self) -> None:
        ride = self.ride(status=AssignmentStatus.PENDING)

        self.assertEqual(self.end(ride, self.today).status_code, 409)

    def test_delete_removes_the_ride_and_is_audited(self) -> None:
        ride = self.ride()

        self.assertEqual(self.client.delete(f"{RIDES}/{ride.pk}").status_code, 204)

        self.assertEqual(self.listed(RIDES), [])
        self.assertTrue(AuditLog.objects.filter(resource_id=ride.pk, action="delete").exists())

    def test_a_past_ride_is_corrected_after_its_route_is_deleted(self) -> None:
        last = self.today - DAY
        cut, wrong = (self.ride(status=AssignmentStatus.ENDED, end_date=last) for _ in range(2))
        self.assertEqual(self.client.delete(f"{ROUTES}/{self.line.pk}").status_code, 204)

        self.assertEqual(self.end(cut, last - DAY).status_code, 200)
        self.assertEqual(self.client.delete(f"{RIDES}/{wrong.pk}").status_code, 204)

        self.assertEqual(self.reload(cut).end_date, last - DAY)
        self.assertEqual(self.listed(RIDES), [str(cut.pk)])


class ReadTests(AssignmentTestCase):
    def test_riding_on_filter_includes_future_ended_ride(self) -> None:
        self.allow(*MANAGER_KEYS)
        leaving = self.ride(status=AssignmentStatus.ENDED, end_date=self.today + 5 * DAY)
        staying = self.ride()
        self.ride(status=AssignmentStatus.PENDING)
        self.ride(status=AssignmentStatus.REJECTED)
        later = self.ride(start_date=self.today + 6 * DAY)

        def riding(on) -> set[str]:
            return set(self.listed(RIDES, riding_on=on.isoformat()))

        self.assertEqual(riding(self.today + 5 * DAY), {str(leaving.pk), str(staying.pk)})
        self.assertEqual(riding(self.today + 6 * DAY), {str(staying.pk), str(later.pk)})
        self.assertEqual(riding(self.session.end_date + DAY), set())
        with tenant_context(self.tenant.id):
            StudentTransportAssignment.objects.filter(pk=staying.pk).update(
                deleted_at=staying.created_at
            )
            left = riding_on(StudentTransportAssignment.objects.all(), on=self.today)
            self.assertEqual([ride.pk for ride in left], [leaving.pk])

    def test_the_list_costs_the_same_for_one_ride_as_for_many(self) -> None:
        self.allow(*MANAGER_KEYS)
        child = self.student()
        self.ride(child, drop_stop=self.stop(self.line))
        with tenant_context(self.tenant.id):
            guardian = portal_account(linked_guardian(self.tenant, child))
        grant(guardian, VIEW, is_restricted_principal=True)

        def cost(user) -> int:
            authenticate(self.client, user)
            self.listed(RIDES)  # fills the permission caches
            with CaptureQueriesContext(connection) as captured:
                self.listed(RIDES)
            return len(captured)

        one = [cost(self.user), cost(guardian)]
        for days in (40, 50, 60):
            start = self.today - days * DAY
            self.ride(child, start_date=start, end_date=start + DAY, status=AssignmentStatus.ENDED)

        self.assertEqual([cost(self.user), cost(guardian)], one)

    def test_filters(self) -> None:
        self.allow(*MANAGER_KEYS)
        drop = self.stop(self.line)
        ride = self.ride(drop_stop=drop)
        self.ride(route=self.route(), status=AssignmentStatus.PENDING)

        for params in (
            {"route_id": self.line.pk},
            {"student_id": ride.student_id},
            {"stop_id": drop.pk},
            {"stop_id": self.gate.pk},
            {"status": "active"},
        ):
            with self.subTest(params=params):
                self.assertEqual(self.listed(RIDES, **params), [str(ride.pk)])

    def test_a_driver_sees_only_their_own_routes_riders(self) -> None:
        user = self.sign_in(ROUTE_VIEW, VIEW)
        driver = self.driver(user=user)
        ride = self.ride(route=self.route(driver=driver))
        self.ride()

        self.assertEqual(self.listed(RIDES), [str(ride.pk)])

    def test_a_driver_reads_only_who_rides_today_and_no_decision_note(self) -> None:
        line = self.route(driver=self.driver(user=self.sign_in(VIEW)))
        yesterday, tomorrow = self.today - DAY, self.today + DAY
        decided = {"decision_note": "Aid case", "created_by": self.user.pk}
        riding = self.ride(route=line, **decided)
        last_day = self.ride(route=line, status=AssignmentStatus.ENDED, end_date=self.today)
        hidden = [
            self.ride(route=line, status=AssignmentStatus.ENDED, end_date=yesterday),
            self.ride(route=line, status=AssignmentStatus.PENDING),
            self.ride(route=line, status=AssignmentStatus.REJECTED),
            self.ride(route=line, start_date=tomorrow),
        ]

        self.assertCountEqual(self.listed(RIDES), [str(riding.pk), str(last_day.pk)])
        for ride in hidden:
            self.assertEqual(self.client.get(f"{RIDES}/{ride.pk}").status_code, 404)
        body = self.client.get(f"{RIDES}/{riding.pk}").json()["data"]
        self.assertEqual((body["decision_note"], body["created_by"]), ("", None))

    def test_who_manages_or_decides_rides_reads_the_decision_note(self) -> None:
        self.ride(status=AssignmentStatus.REJECTED, decision_note="Full", created_by=self.user.pk)

        for key in (UPDATE, ASSIGN, APPROVE):
            with self.subTest(key=key):
                self.sign_in(VIEW, key)
                (body,) = self.client.get(RIDES).json()["data"]
                self.assertEqual(
                    (body["decision_note"], body["created_by"]), ("Full", str(self.user.pk))
                )

    def test_managing_one_campus_does_not_show_a_note_on_ones_own_run_elsewhere(self) -> None:
        with tenant_context(self.tenant.id):
            far = CampusFactory(tenant=self.tenant)
        user = self.sign_in(VIEW)
        grant(user, ASSIGN, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        managed = self.ride(route=self.route(campus=self.campus), decision_note="Mine")
        driven = self.route(campus=far, driver=self.driver(user=user))
        own_run = self.ride(self.student(campus=far), driven, decision_note="Theirs")

        rows = self.client.get(RIDES).json()["data"]

        notes = {row["id"]: row["decision_note"] for row in rows}
        self.assertEqual(notes, {str(managed.pk): "Mine", str(own_run.pk): ""})

    def test_the_assigned_scope_is_the_riders_of_the_routes_one_runs(self) -> None:
        user = self.sign_in(ROUTE_VIEW, VIEW, scope=RecordScope.ASSIGNED)
        ride = self.ride(route=self.route(driver=self.driver(user=user)))
        other = self.ride()

        self.assertEqual(self.listed(RIDES), [str(ride.pk)])
        self.assertEqual(self.client.get(f"{RIDES}/{other.pk}").status_code, 404)
        manifest = self.client.get(f"{ROUTES}/{ride.route_id}/manifest", {"shift": "morning"})
        self.assertEqual(manifest.status_code, 200, manifest.content)
        self.assertEqual(len(manifest.json()["data"]["riders"]), 1)

    def test_a_family_sees_only_its_own_rides(self) -> None:
        child, other = self.student(), self.student()
        ride = self.ride(child, decision_note="Aid case", created_by=self.user.pk)
        theirs = self.ride(other)
        with tenant_context(self.tenant.id):
            guardian = portal_account(linked_guardian(self.tenant, child))
            pupil = portal_account(child)
            no_access = portal_account(
                linked_guardian(self.tenant, child, email=None, has_portal_access=False)
            )
        # Portal invites give `own`. `all` is what an older or hand-made role assignment may hold.
        for user, scope in (
            (guardian, RecordScope.OWN),
            (pupil, RecordScope.ALL),
            (no_access, RecordScope.OWN),
        ):
            grant(user, VIEW, ASSIGN, scope=scope, is_restricted_principal=True)

        for user in (guardian, pupil):
            with self.subTest(user=user.pk):
                authenticate(self.client, user)
                self.assertEqual(self.listed(RIDES), [str(ride.pk)])
                self.assertEqual(self.client.get(f"{RIDES}/{theirs.pk}").status_code, 404)
                body = self.client.get(f"{RIDES}/{ride.pk}").json()["data"]
                self.assertEqual((body["decision_note"], body["created_by"]), ("", None))
                self.assertEqual(self.end(ride, self.today).status_code, 403)
        authenticate(self.client, no_access)
        self.assertEqual(self.listed(RIDES), [])


class LockOrderTests(AssignmentTestCase):
    """Student, routes by id, vehicle, ride: the reverse could deadlock with another write."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(*MANAGER_KEYS, APPROVE)
        self.full_line(capacity=9)

    def locks(self, send, status_code: int = 200) -> list[str]:
        with CaptureQueriesContext(connection) as captured:
            response = send()
        self.assertEqual(response.status_code, status_code, response.content)
        self.captured = captured
        return locked_tables(captured)

    def assert_routes_locked_by_id(self, *routes) -> None:
        locks = [
            query["sql"].replace("-", "")
            for query in self.captured.captured_queries
            if 'FROM "routes"' in query["sql"] and "FOR UPDATE" in query["sql"]
        ]
        for pk, sql in zip(sorted(route.pk for route in routes), locks, strict=True):
            self.assertIn(pk.hex, sql)

    def test_approving_a_replacement_locks_both_routes_by_id(self) -> None:
        for _ in range(2):  # new ids each time, so both orders are likely covered
            old = self.ride(route=self.route())
            ride = self.ride(
                old.student, replaces=old, status=AssignmentStatus.PENDING, start_date=self.today
            )

            self.assertEqual(
                self.locks(lambda ride=ride: self.act(ride, "approve")),
                [STUDENTS, STUDENTS, ROUTES_TABLE, ROUTES_TABLE, RIDES_TABLE],
            )
            self.assert_routes_locked_by_id(self.line, old.route)

    def test_exit_locks_the_student_then_routes_then_rides(self) -> None:
        student = self.student()
        old = self.ride(student, self.route())
        self.ride(student, replaces=old, status=AssignmentStatus.PENDING)

        with tenant_context(self.tenant.id), CaptureQueriesContext(connection) as captured:
            end_on_exit(student_id=student.pk, actor_id=self.user.pk)

        self.assertEqual(locked_tables(captured), [STUDENTS, ROUTES_TABLE, RIDES_TABLE])

    def test_the_student_lock_lets_other_rows_reference_the_student(self) -> None:
        one, two = self.student(), self.student()

        for send, code in ((lambda: self.assign(one), 201), (lambda: self.bulk(two), 200)):
            self.locks(send, code)
            for query in self.captured.captured_queries:
                if 'FROM "students"' in query["sql"]:
                    self.assertNotIn("FOR UPDATE", query["sql"])

    def test_assign(self) -> None:
        student = self.student()

        self.assertEqual(
            self.locks(lambda: self.assign(student), 201),
            [STUDENTS, ROUTES_TABLE, VEHICLES_TABLE, RIDES_TABLE],
        )

    def test_replace_locks_both_routes_by_id(self) -> None:
        student = self.student()
        other = self.route()
        self.ride(student, other)

        self.assertEqual(
            self.locks(lambda: self.assign(student, replace=True), 201),
            [STUDENTS, ROUTES_TABLE, ROUTES_TABLE, VEHICLES_TABLE, RIDES_TABLE],
        )
        self.assert_routes_locked_by_id(self.line, other)

    def test_bulk_locks_every_student_first(self) -> None:
        one, two = self.student(), self.student()

        self.assertEqual(
            self.locks(lambda: self.bulk(one, two)),
            [STUDENTS, ROUTES_TABLE, VEHICLES_TABLE, RIDES_TABLE],
        )

    def test_changing_a_ride(self) -> None:
        # The student twice: the view reads the audit's `before` under that lock.
        expected = [STUDENTS, STUDENTS, ROUTES_TABLE, RIDES_TABLE]
        ride = self.ride()
        asked = [self.ride(status=AssignmentStatus.PENDING) for _ in range(2)]

        self.assertEqual(self.locks(lambda: self.end(ride, self.today)), expected)
        self.assertEqual(self.locks(lambda: self.act(asked[0], "approve")), expected)
        self.assertEqual(self.locks(lambda: self.act(asked[1], "reject")), expected)
        self.assertEqual(
            self.locks(lambda: self.client.delete(f"{RIDES}/{ride.pk}"), 204), expected
        )

    def test_starting_a_ride_takes_the_charges_lock_before_any_row(self) -> None:
        asked = self.ride(status=AssignmentStatus.PENDING)
        one, two = self.student(), self.student()
        sends = {
            "assign": (lambda: self.assign(one), 201),
            "bulk": (lambda: self.bulk(two), 200),
            "approve": (lambda: self.act(asked, "approve"), 200),
        }

        for name, (send, status_code) in sends.items():
            with self.subTest(name):
                self.locks(send, status_code)
                locks = [
                    query["sql"]
                    for query in self.captured.captured_queries
                    if re.search(r"pg_advisory_xact_lock|FOR (NO KEY )?UPDATE", query["sql"])
                ]
                self.assertIn(
                    f"pg_advisory_xact_lock({AdvisoryLockNamespace.STUDENT_CHARGES:d},", locks[0]
                )


class AuditTests(AssignmentTestCase):
    def test_before_is_the_ride_as_it_was_when_locked(self) -> None:
        """Another request changed it after this one loaded it."""
        self.allow(*MANAGER_KEYS, APPROVE)
        moved = self.today - 7 * DAY
        lock = services.lock_rides_of
        pending = {"status": AssignmentStatus.PENDING}
        for action, fields, send in (
            ("end", {}, lambda ride: self.end(ride, self.today)),
            ("approve", pending, lambda ride: self.act(ride, "approve")),
            ("reject", pending, lambda ride: self.act(ride, "reject")),
            ("delete", {}, lambda ride: self.client.delete(f"{RIDES}/{ride.pk}")),
        ):
            ride = self.ride(**fields)

            def after_another(*args, ride=ride, **kwargs) -> None:
                StudentTransportAssignment.objects.filter(pk=ride.pk).update(start_date=moved)
                lock(*args, **kwargs)

            with (
                self.subTest(action),
                mock.patch.object(services, "lock_rides_of", side_effect=after_another),
            ):
                response = send(ride)

                self.assertIn(response.status_code, (200, 204), response.content)
                with tenant_context(self.tenant.id):
                    entry = AuditLog.objects.get(action=action, resource_id=ride.pk)
                self.assertEqual(entry.before["start_date"], moved.isoformat())


class CrossTenantTests(AssignmentTestCase):
    def test_cross_tenant_assignment_is_404(self) -> None:
        self.allow(*MANAGER_KEYS, APPROVE)
        ride = self.ride()
        student = self.student()
        other = TenantFactory()
        enable_feature(other, "module.transport")
        with tenant_context(other.id):
            foreign_route = RouteFactory(tenant=other)
            foreign_stop = RouteStopFactory(tenant=other, route=foreign_route)
        # The body's foreign route does not exist for this school.
        self.assert_refused(
            self.assign(student, route_id=foreign_route.pk, pickup_stop_id=foreign_stop.pk),
            400,
            "route_id",
        )
        outsider = UserFactory(tenant=other)
        grant(outsider, *MANAGER_KEYS, APPROVE)
        authenticate(self.client, outsider)
        url = f"{RIDES}/{ride.pk}"

        self.assertEqual(self.listed(RIDES), [])
        for response in (
            self.client.get(url),
            self.client.delete(url),
            self.end(ride, self.today),
            self.act(ride, "approve"),
            self.act(ride, "reject"),
            self.assign(student),
        ):
            self.assertEqual(response.status_code, 404)
        self.assertEqual(self.reload(ride).status, AssignmentStatus.ACTIVE)

    def test_bulk_assign_does_not_find_another_schools_student(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            foreign = StudentFactory(tenant=other, campus=CampusFactory(tenant=other))
        self.allow(*MANAGER_KEYS)
        mine = self.student()

        response = self.bulk(mine, foreign)

        self.assertEqual(response.status_code, 200, response.content)
        outcomes = {row["student_id"]: row["outcome"] for row in response.json()["data"]["results"]}
        self.assertEqual(outcomes, {str(mine.pk): "assigned", str(foreign.pk): "not_found"})
        for tenant in (self.tenant, other):
            with tenant_context(tenant.id):
                rides = StudentTransportAssignment.objects.filter(student_id=foreign.pk)
                self.assertFalse(rides.exists())


class StudentKeyTests(AssignmentTestCase):
    def test_assigning_also_needs_to_read_the_student(self) -> None:
        self.allow(*(key for key in MANAGER_KEYS if key != STUDENT_VIEW))
        student = self.student()

        self.assertEqual(self.assign(student).status_code, 404)
        self.assertEqual(self.bulk(student).json()["data"]["results"][0]["outcome"], "not_found")
