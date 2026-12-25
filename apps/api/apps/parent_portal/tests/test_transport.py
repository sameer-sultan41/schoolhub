"""The portal's transport card: whose rides, in what state, and what a family is told of them."""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.parent_portal.tests.base import (
    GUARDIAN_KEYS,
    PORTAL_FEATURES,
    TODAY,
    URL,
    ParentPortalTestCase,
)
from apps.staff_management.models import EmploymentStatus
from apps.student_management.models import StudentGuardian
from apps.student_management.tests.factories import StudentFactory
from apps.transport.models import (
    AssignmentStatus,
    DriverStatus,
    RouteStatus,
    StudentTransportAssignment,
    TransportRole,
    VehicleStatus,
)
from apps.transport.tests.factories import (
    CampusFactory,
    DriverFactory,
    RouteFactory,
    RouteStopFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    VehicleFactory,
    authenticate,
    disable_feature,
    enable_feature,
    grant,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

RIDES = "/api/v1/student-transport-assignments"
RIDE_VIEW = "transport.assignment.view"
DAY = datetime.timedelta(days=1)
FAMILY_RIDES = "apps.parent_portal.services.transport_services.family_rides"


class TransportCardTestCase(ParentPortalTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.vehicle = VehicleFactory(tenant=self.tenant, registration_no="LEA 1234")
            self.staff = StaffFactory(
                tenant=self.tenant,
                campus=self.campus,
                first_name="Imran",
                last_name="Butt",
                phone="+923001234567",
            )
            self.driver = DriverFactory(tenant=self.tenant, staff=self.staff)
            self.line = RouteFactory(
                tenant=self.tenant,
                name="Gulberg",
                vehicle=self.vehicle,
                driver=self.driver,
                default_fee_amount=Decimal("4000.00"),
            )
            self.gate = RouteStopFactory(
                tenant=self.tenant,
                route=self.line,
                name="Main Market",
                pickup_time=datetime.time(7, 10),
                drop_time=datetime.time(14, 20),
                fee_amount=Decimal("3500.00"),
            )

    def ride(self, student=None, **fields) -> StudentTransportAssignment:
        with tenant_context(self.tenant.id):
            return StudentTransportAssignment.objects.create(
                **{
                    "tenant": self.tenant,
                    "student": student or self.students[0],
                    "route": self.line,
                    "pickup_stop": self.gate,
                    "academic_session": self.session,
                    "start_date": TODAY - 30 * DAY,
                    "status": AssignmentStatus.ACTIVE,
                    **fields,
                }
            )

    def change(self, row, **fields) -> None:
        with tenant_context(self.tenant.id):
            type(row).objects.filter(pk=row.pk).update(**fields)

    def rides(self, user=None) -> list[dict]:
        """The first child's rides."""
        return self.dashboard(user)["children"][0]["transport"]["rides"]

    def states(self) -> list[tuple[str, str]]:
        return [(ride["id"], ride["state"]) for ride in self.rides()]


class WhoseRidesTests(TransportCardTestCase):
    def test_a_ride_carries_what_a_family_needs_and_nothing_private(self) -> None:
        ride = self.ride(decision_note="Aid case", created_by=self.guardian_user.pk)

        self.assertEqual(
            self.rides(),
            [
                {
                    "id": str(ride.pk),
                    "state": "active",
                    "replaces_current": False,
                    "route_name": "Gulberg",
                    "route_shift": "both",
                    "route_running": True,
                    "pickup_stop_name": "Main Market",
                    "pickup_time": "07:10:00",
                    "drop_stop_name": "Main Market",
                    "drop_time": "14:20:00",
                    "vehicle_registration_no": "LEA 1234",
                    "driver_name": "Imran Butt",
                    "monthly_fee": "3500.00",
                    "start_date": (TODAY - 30 * DAY).isoformat(),
                    "end_date": None,
                }
            ],
        )
        body = self.client.get(URL).content.decode()
        for private in ("3001234567", "Aid case", "decision_note", "created_by"):
            self.assertNotIn(private, body)

    def test_guardian_reads_own_child_only(self) -> None:
        mine = self.ride(self.students[0])
        theirs = self.ride(self.students[2])

        data = self.dashboard()

        shown = [ride["id"] for child in data["children"] for ride in child["transport"]["rides"]]
        self.assertEqual(shown, [str(mine.pk)])
        self.assertEqual(self.client.get(f"{RIDES}/{mine.pk}").status_code, 200)
        self.assertEqual(self.client.get(f"{RIDES}/{theirs.pk}").status_code, 404)

    def test_each_child_gets_their_own_ride(self) -> None:
        expected = [[str(self.ride(student).pk)] for student in self.students[:2]]

        cards = [child["transport"]["rides"] for child in self.dashboard()["children"]]

        self.assertEqual([[row["id"] for row in card] for card in cards], expected)

    def test_revoked_portal_access_is_404(self) -> None:
        ride = self.ride(self.students[1])
        self.assertEqual(self.client.get(f"{RIDES}/{ride.pk}").status_code, 200)
        with tenant_context(self.tenant.id):
            StudentGuardian.objects.filter(student=self.students[1]).update(has_portal_access=False)

        data = self.dashboard()

        self.assertEqual(self.child_ids(data), [str(self.students[0].pk)])
        self.assertEqual(self.client.get(f"{RIDES}/{ride.pk}").status_code, 404)

    def test_student_sees_own_ride(self) -> None:
        pupil = UserFactory(tenant=self.tenant)
        grant(pupil, *GUARDIAN_KEYS, scope=RecordScope.OWN, is_restricted_principal=True)
        self.change(self.students[1], user_id=pupil.pk)
        ride = self.ride(self.students[1])
        self.ride(self.students[0])

        self.assertEqual([row["id"] for row in self.rides(pupil)], [str(ride.pk)])

    def test_another_schools_child_is_404(self) -> None:
        other = TenantFactory()
        for key in ("module.students", *PORTAL_FEATURES):
            enable_feature(other, key)
        ride = self.ride()
        stranger = UserFactory(tenant=other)
        grant(stranger, *GUARDIAN_KEYS, scope=RecordScope.ALL, is_restricted_principal=True)
        with tenant_context(other.id):
            StudentFactory(tenant=other, campus=CampusFactory(tenant=other), user_id=stranger.pk)

        self.assertEqual(self.rides(stranger), [])
        for path in (f"/api/v1/students/{self.students[0].pk}", f"{RIDES}/{ride.pk}"):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 404)


class WhichRidesTests(TransportCardTestCase):
    def test_a_child_without_a_ride_has_an_empty_card(self) -> None:
        self.ride(status=AssignmentStatus.REJECTED)
        self.ride(status=AssignmentStatus.ENDED, end_date=TODAY - DAY)

        self.assertEqual(self.dashboard()["children"][0]["transport"], {"rides": []})

    def test_an_ended_ride_shows_through_its_last_day(self) -> None:
        ride = self.ride(status=AssignmentStatus.ENDED, end_date=TODAY)

        self.assertEqual(self.states(), [(str(ride.pk), "ending")])
        self.assertEqual(self.rides()[0]["end_date"], TODAY.isoformat())

    def test_a_last_day_past_the_session_is_not_an_ending(self) -> None:
        self.ride(end_date=self.session.end_date + DAY)

        (ride,) = self.rides()

        self.assertEqual((ride["state"], ride["end_date"]), ("active", None))

    def test_a_ride_from_tomorrow_starts_later(self) -> None:
        ride = self.ride(start_date=TODAY + DAY)
        self.assertEqual(self.states(), [(str(ride.pk), "upcoming")])

        self.change(ride, start_date=TODAY)
        self.assertEqual(self.states(), [(str(ride.pk), "active")])

    def test_a_request_names_no_bus_or_driver(self) -> None:
        # Its first day has passed, and it is still only a request.
        self.ride(status=AssignmentStatus.PENDING, start_date=TODAY - DAY)

        (ride,) = self.rides()

        self.assertEqual((ride["state"], ride["replaces_current"]), ("pending", False))
        self.assertEqual(ride["start_date"], (TODAY - DAY).isoformat())
        self.assertEqual((ride["route_name"], ride["monthly_fee"]), ("Gulberg", "3500.00"))
        self.assertIsNone(ride["vehicle_registration_no"])
        self.assertIsNone(ride["driver_name"])

    def test_a_requested_change_follows_the_ride_that_still_runs(self) -> None:
        running = self.ride()
        # The earlier start date must not put the request first.
        asked = self.ride(
            status=AssignmentStatus.PENDING, start_date=TODAY - 40 * DAY, replaces=running
        )

        self.assertEqual(self.states(), [(str(running.pk), "active"), (str(asked.pk), "pending")])
        self.assertEqual([row["replaces_current"] for row in self.rides()], [False, True])

        # The ride it was to replace is over: nothing is being replaced any more.
        self.change(running, status=AssignmentStatus.ENDED, end_date=TODAY - DAY)
        self.assertEqual([row["replaces_current"] for row in self.rides()], [False])

    def test_a_ride_that_will_not_run_on_until_the_approval_is_not_called_current(self) -> None:
        with tenant_context(self.tenant.id):
            closed = RouteFactory(tenant=self.tenant, status=RouteStatus.INACTIVE)
            stop = RouteStopFactory(tenant=self.tenant, route=closed)
        cases = {
            "ended for a later day": {
                "status": AssignmentStatus.ENDED,
                "end_date": TODAY + 5 * DAY,
            },
            "not started yet": {"start_date": TODAY + DAY},
            "route switched off": {"route": closed, "pickup_stop": stop},
        }
        for case, fields in cases.items():
            with self.subTest(case=case):
                replaced = self.ride(self.students[0], **fields)
                asked = self.ride(
                    status=AssignmentStatus.PENDING, start_date=TODAY + 9 * DAY, replaces=replaced
                )

                rides = self.rides()

                self.assertEqual([row["id"] for row in rides], [str(replaced.pk), str(asked.pk)])
                self.assertEqual([row["replaces_current"] for row in rides], [False, False])
                for row in (asked, replaced):
                    self.change(row, deleted_at=timezone.now())


class RideDetailTests(TransportCardTestCase):
    def test_a_route_without_a_bus_or_driver_says_so(self) -> None:
        self.ride()
        self.change(self.line, vehicle=None, driver=None)

        (ride,) = self.rides()

        self.assertIsNone(ride["vehicle_registration_no"])
        self.assertIsNone(ride["driver_name"])

    def test_a_route_that_is_switched_off_names_no_bus_or_driver(self) -> None:
        ride = self.ride()
        self.change(self.line, status=RouteStatus.INACTIVE)

        (row,) = self.rides()

        self.assertEqual((row["id"], row["state"]), (str(ride.pk), "active"))
        self.assertIs(row["route_running"], False)
        self.assertIsNone(row["vehicle_registration_no"])
        self.assertIsNone(row["driver_name"])

    def test_a_bus_off_the_road_is_not_named(self) -> None:
        self.ride()
        for status in (VehicleStatus.IN_MAINTENANCE, VehicleStatus.RETIRED):
            with self.subTest(status=status):
                self.change(self.vehicle, status=status)
                self.assertIsNone(self.rides()[0]["vehicle_registration_no"])

    def test_a_driver_who_no_longer_drives_is_not_named(self) -> None:
        self.ride()
        self.change(self.driver, status=DriverStatus.INACTIVE)
        self.assertIsNone(self.rides()[0]["driver_name"])

        self.change(self.driver, status=DriverStatus.ACTIVE)
        self.assertEqual(self.rides()[0]["driver_name"], "Imran Butt")
        self.change(self.staff, employment_status=EmploymentStatus.RESIGNED)
        self.assertIsNone(self.rides()[0]["driver_name"])

    def test_someone_no_longer_registered_as_a_driver_is_not_named(self) -> None:
        self.ride()
        self.change(self.driver, transport_role=TransportRole.ATTENDANT)

        self.assertIsNone(self.rides()[0]["driver_name"])

    def test_a_driver_is_named_through_the_licences_last_day(self) -> None:
        self.ride()
        self.change(self.driver, license_expiry=TODAY)
        self.assertEqual(self.rides()[0]["driver_name"], "Imran Butt")

        self.change(self.driver, license_expiry=TODAY - DAY)
        self.assertIsNone(self.rides()[0]["driver_name"])

    def test_the_drop_stop_can_differ_from_the_pickup_stop(self) -> None:
        with tenant_context(self.tenant.id):
            park = RouteStopFactory(
                tenant=self.tenant, route=self.line, name="Park", drop_time=datetime.time(14, 45)
            )
        self.ride(drop_stop=park)

        (ride,) = self.rides()

        self.assertEqual((ride["drop_stop_name"], ride["drop_time"]), ("Park", "14:45:00"))
        self.assertEqual(ride["monthly_fee"], "3500.00")

    def test_the_fee_falls_back_to_the_route_and_is_null_when_unset(self) -> None:
        self.ride()
        self.change(self.gate, fee_amount=None)
        self.assertEqual(self.rides()[0]["monthly_fee"], "4000.00")

        self.change(self.line, default_fee_amount=None)
        self.assertIsNone(self.rides()[0]["monthly_fee"])

        # A free stop on a paid route is free.
        self.change(self.line, default_fee_amount=Decimal("4000.00"))
        self.change(self.gate, fee_amount=Decimal("0.00"))
        self.assertEqual(self.rides()[0]["monthly_fee"], "0.00")


class CardAccessTests(TransportCardTestCase):
    def test_the_card_is_null_while_the_module_is_off(self) -> None:
        self.ride()
        disable_feature(self.tenant, "module.transport")

        with mock.patch(FAMILY_RIDES) as family_rides:
            data = self.dashboard()

        family_rides.assert_not_called()
        self.assertIs(data["modules"]["transport"], False)
        self.assertEqual([child["transport"] for child in data["children"]], [None, None])
        self.assertIsNotNone(data["children"][0]["fees"])

    def test_the_card_is_null_without_the_key(self) -> None:
        self.ride()
        user = self.make_guardian(
            self.students[0], keys=[key for key in GUARDIAN_KEYS if key != RIDE_VIEW]
        )

        with mock.patch(FAMILY_RIDES) as family_rides:
            data = self.dashboard(user)

        family_rides.assert_not_called()
        self.assertIs(data["modules"]["transport"], False)
        self.assertIsNone(data["children"][0]["transport"])

    def test_home_card_query_count_is_constant(self) -> None:
        for student in self.students:
            self.ride(student)
            self.ride(student, status=AssignmentStatus.PENDING)
        one = self.make_guardian(self.students[0])
        three = self.make_guardian(*self.students)

        def cost(user) -> int:
            authenticate(self.client, user)
            self.client.get(URL)  # fills the permission caches
            with CaptureQueriesContext(connection) as captured:
                children = self.client.get(URL).json()["data"]["children"]
            self.assertTrue(all(len(child["transport"]["rides"]) == 2 for child in children))
            return len(captured)

        self.assertEqual(cost(one), cost(three))
