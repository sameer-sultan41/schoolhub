"""Two writes reaching for the same seats at the same moment, each on its own connection."""

from __future__ import annotations

import datetime
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

from django.db import connections
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.exceptions import APIException

from apps.admissions.tests.races import LOCK_WAIT_SECONDS, ContenderPid, wait_until_blocked
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    ClassFactory,
    SectionFactory,
)
from apps.student_management.models import Student
from apps.student_management.services import withdraw_student
from apps.student_management.tests.factories import StudentEnrollmentFactory, StudentFactory
from apps.student_management.tests.portal_helpers import linked_guardian, portal_account
from apps.transport.assignments.services import (
    BulkResult,
    Refusal,
    RideRefused,
    assign_transport,
)
from apps.transport.assignments.session_copy import copy_riders
from apps.transport.models import (
    AssignmentStatus,
    Driver,
    Route,
    StudentTransportAssignment,
    Vehicle,
)
from apps.transport.notifications import (
    ROUTE_CHANGED,
    ROUTE_UNCOVERED,
    announce_route_change,
    route_changed,
)
from apps.transport.reminders import send_daily_notices
from apps.transport.route_stops.services import lock_route
from apps.transport.routes.allocation import allocate_route
from apps.transport.scope import ROUTE_UPDATE, ROUTE_VIEW
from apps.transport.tests.factories import (
    CampusFactory,
    RouteFactory,
    RouteStopFactory,
    TenantFactory,
    UserFactory,
    VehicleFactory,
    grant,
)
from apps.transport.vehicles.services import update_vehicle
from core.api.exceptions import DomainRuleViolation
from core.notifications.models import Notification
from core.tenancy.context import tenant_atomic
from core.tenancy.models import TenantSettings


def any_campus(campus_id) -> None:
    """These tests are about seats, not reach."""


class RaceTestCase(TransactionTestCase):
    """One bus with one seat, and two connections."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        self.today = self.tenant.local_date()
        with tenant_atomic(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.session = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=self.today - datetime.timedelta(days=30),
                end_date=self.today + datetime.timedelta(days=30),
            )
            self.vehicle = VehicleFactory(tenant=self.tenant, capacity=1)
            self.route = RouteFactory(tenant=self.tenant, vehicle=self.vehicle)
            self.stop = RouteStopFactory(tenant=self.tenant, route=self.route)

    def student(self) -> Student:
        with tenant_atomic(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)
            school_class = ClassFactory(tenant=self.tenant)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=self.session,
                school_class=school_class,
                section=SectionFactory(
                    tenant=self.tenant, school_class=school_class, campus=self.campus
                ),
            )
            return student

    def race(self, first: Callable[[], object], second: Callable[[], object]) -> object:
        """Run `second` while `first` is uncommitted; return its result, or the refusal it got."""
        pid = ContenderPid()

        def contender() -> object:
            try:
                pid.record()
                with tenant_atomic(self.tenant.id):
                    return second()
            except APIException as refusal:
                return refusal
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                first()
                contending = pool.submit(contender)
                wait_until_blocked(self, contending, pid, "second write")
            return contending.result(timeout=LOCK_WAIT_SECONDS)

    def assign(self, student: Student) -> Callable[[], object]:
        return lambda: assign_transport(
            student_id=student.pk,
            route_id=self.route.pk,
            pickup_stop_id=self.stop.pk,
            drop_stop_id=None,
            academic_session_id=self.session.pk,
            start_date=self.today,
            replace=False,
            actor_id=self.user.pk,
            assert_reach=any_campus,
        )

    def store_ride(self) -> None:
        assign = self.assign(self.student())
        with tenant_atomic(self.tenant.id):
            assign()

    def ride_count(self) -> int:
        with tenant_atomic(self.tenant.id):
            return StudentTransportAssignment.objects.alive().count()


class SeatRaceTests(RaceTestCase):
    def test_last_seat_race_admits_one(self) -> None:
        outcome = self.race(self.assign(self.student()), self.assign(self.student()))

        self.assertIsInstance(outcome, RideRefused)
        self.assertEqual(outcome.refusal, Refusal.ROUTE_FULL)
        self.assertEqual(self.ride_count(), 1)

    def test_a_capacity_cut_waits_for_a_rider_being_assigned(self) -> None:
        with tenant_atomic(self.tenant.id):
            type(self.vehicle).objects.filter(pk=self.vehicle.pk).update(capacity=2)
        self.store_ride()

        outcome = self.race(
            self.assign(self.student()),
            lambda: update_vehicle(
                vehicle=self.vehicle,
                data={"capacity": 1},
                actor_id=self.user.pk,
                assert_reach=any_campus,
            ),
        )

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(set(outcome.detail), {"capacity"})

    def test_a_smaller_vehicle_waits_for_a_rider_being_assigned(self) -> None:
        with tenant_atomic(self.tenant.id):
            type(self.route).objects.filter(pk=self.route.pk).update(vehicle=None)
        self.store_ride()

        outcome = self.race(
            self.assign(self.student()),
            lambda: allocate_route(
                route=lock_route(self.route.pk, any_campus),
                changes={"vehicle": self.vehicle},
                actor_id=self.user.pk,
                vehicles=Vehicle.objects.alive(),
                drivers=Driver.objects.alive(),
                today=self.today,
            ),
        )

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(set(outcome.detail), {"vehicle_id"})

    def test_assigning_waits_for_a_withdrawal_and_is_refused(self) -> None:
        student = self.student()

        outcome = self.race(
            lambda: withdraw_student(
                student=student,
                reason="Relocating",
                effective_date=self.today,
                actor_id=self.user.pk,
            ),
            self.assign(student),
        )

        self.assertIsInstance(outcome, RideRefused)
        self.assertEqual(outcome.refusal, Refusal.STUDENT_NOT_ACTIVE)
        self.assertEqual(self.ride_count(), 0)


class CopyRidersRaceTests(RaceTestCase):
    def test_two_managers_copying_one_rider_give_them_one_ride(self) -> None:
        student = self.student()
        with tenant_atomic(self.tenant.id):
            old_session = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=self.session.start_date - datetime.timedelta(days=300),
                end_date=self.session.start_date - datetime.timedelta(days=1),
            )
            StudentTransportAssignment.objects.create(
                tenant=self.tenant,
                student=student,
                route=self.route,
                pickup_stop=self.stop,
                academic_session=old_session,
                start_date=old_session.start_date,
                status=AssignmentStatus.ACTIVE,
            )

        def copy() -> list[BulkResult]:
            outcomes = copy_riders(
                student_ids=[student.pk],
                students=Student.objects.alive(),
                route_id=self.route.pk,
                source_session=old_session,
                academic_session_id=self.session.pk,
                start_date=self.today,
                actor_id=self.user.pk,
                assert_reach=any_campus,
            )
            return [outcome.outcome for outcome in outcomes]

        self.assertEqual(self.race(copy, copy), [BulkResult.ALREADY_ASSIGNED])

        self.assertEqual(self.ride_count(), 2)  # the old ride and one new


class RouteChangeNoticeRaceTests(RaceTestCase):
    """Two workers with one route's change (ADR-0077)."""

    def setUp(self) -> None:
        super().setUp()
        student = self.student()
        with tenant_atomic(self.tenant.id):
            self.parent = portal_account(linked_guardian(self.tenant, student))
            self.assign(student)()
            due_at = timezone.now() - datetime.timedelta(minutes=1)
            Route.objects.filter(pk=self.route.pk).update(families_notice_due_at=due_at)

    def told(self) -> list:
        with tenant_atomic(self.tenant.id):
            notices = Notification.objects.filter(event_key=ROUTE_CHANGED)
            return list(notices.values_list("user_id", flat=True))

    def announce(self) -> bool:
        return announce_route_change(self.route.pk)

    def test_two_workers_send_one_notice(self) -> None:
        self.assertIs(self.race(self.announce, self.announce), False)

        self.assertEqual(self.told(), [self.parent.pk])

    def test_a_worker_that_waited_for_a_new_change_leaves_it_its_quiet_period(self) -> None:
        def change() -> None:
            lock_route(self.route.pk, any_campus)
            route_changed(tenant_id=self.tenant.pk, route_id=self.route.pk)

        self.assertIs(self.race(change, self.announce), False)

        self.assertEqual(self.told(), [])


class UncoveredNoticeRaceTests(RaceTestCase):
    """Two hourly passes that overlap: "told today" is only read, so nothing is claimed."""

    def setUp(self) -> None:
        super().setUp()
        self.store_ride()  # the route has a bus and a rider, and no driver
        with tenant_atomic(self.tenant.id):
            grant(self.user, ROUTE_VIEW, ROUTE_UPDATE)
            # Whatever day the tests run on is a school day.
            every_day = {"working_days": list(range(7)), "holidays": []}
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"academic": every_day}
            )

    def test_the_second_pass_waits_and_does_not_repeat_the_notice(self) -> None:
        def sweep() -> int:
            return send_daily_notices(self.tenant.pk, today=self.today)

        self.assertEqual(self.race(sweep, sweep), 0)

        with tenant_atomic(self.tenant.id):
            notices = Notification.objects.filter(event_key=ROUTE_UNCOVERED)
            self.assertEqual([notice.user_id for notice in notices], [self.user.pk])
