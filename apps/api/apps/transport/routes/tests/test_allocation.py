"""`POST /routes/{id}:allocate` and the uncovered reasons (transport.md §5.5, §11)."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.attendance.models import LeaveRequest, LeaveStatus, RequesterType
from apps.hr_leave.tests.factories import LeaveTypeFactory
from apps.staff_management.models import Staff
from apps.transport.models import DriverStatus, Route, RouteStatus, TransportRole, VehicleStatus
from apps.transport.routes.allocation import allocate_route, route_warnings, uncovered_reasons
from apps.transport.scope import reachable_drivers, reachable_vehicles
from apps.transport.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    VehicleFactory,
    authenticate,
    grant,
)
from apps.transport.tests.route_base import ALL_KEYS, ROUTES, VIEW, RouteTestCase, locked_tables
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

DAY = datetime.timedelta(days=1)


class AllocationTestCase(RouteTestCase):
    def allocate(self, route: Route, **slots):
        body = {f"{slot}_id": str(row.pk) if row else None for slot, row in slots.items()}
        return self.client.post(f"{ROUTES}/{route.pk}:allocate", body, format="json")

    def on_leave(self, driver, start=None, end=None) -> None:
        with tenant_context(self.tenant.id):
            LeaveRequest.objects.create(
                tenant=self.tenant,
                requester_type=RequesterType.STAFF,
                staff=driver.staff,
                submitted_by=self.user.pk,
                leave_type=LeaveTypeFactory(tenant=self.tenant),
                start_date=start or self.today,
                end_date=end or self.today,
                days_count=Decimal("1"),
                reason="Family",
                status=LeaveStatus.APPROVED,
            )

    def assert_refused(self, response, field: str) -> None:
        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {field})


class AllocateTests(AllocationTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*ALL_KEYS)

    def test_allocating_all_three_covers_the_route_and_is_audited(self) -> None:
        route = self.route()
        vehicle, driver, attendant = self.vehicle(capacity=28), self.driver(), self.attendant()

        response = self.allocate(route, vehicle=vehicle, driver=driver, attendant=attendant)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        data = response.json()["data"]
        self.assertEqual(data["vehicle_capacity"], 28)
        self.assertEqual(data["uncovered_reasons"], [])
        entry = AuditLog.objects.get(resource_id=route.pk, action="allocate")
        self.assertIsNone(entry.before["vehicle_id"])
        self.assertEqual(entry.after["vehicle_id"], str(vehicle.pk))

    def test_null_clears_a_slot_and_a_missing_one_stays(self) -> None:
        vehicle, driver = self.vehicle(), self.driver()
        route = self.route(vehicle=vehicle, driver=driver)

        self.allocate(route, driver=None)

        after = self.reload(route)
        self.assertEqual((after.vehicle_id, after.driver_id), (vehicle.pk, None))

    def test_vehicle_must_be_active(self) -> None:
        for state in (VehicleStatus.IN_MAINTENANCE, VehicleStatus.RETIRED):
            with self.subTest(status=state):
                response = self.allocate(self.route(), vehicle=self.vehicle(status=state))

                self.assert_refused(response, "vehicle_id")

    def test_a_vehicle_with_expired_papers_is_allocated_with_a_warning(self) -> None:
        vehicle = self.vehicle(insurance_expiry=self.today - DAY, fitness_expiry=self.today)

        response = self.allocate(self.route(), vehicle=vehicle, driver=self.driver())

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        data = response.json()["data"]
        # A paper is still good on its expiry day.
        self.assertEqual(data["warnings"], ["vehicle_insurance_expired"])
        self.assertEqual(data["uncovered_reasons"], [])
        listed = self.client.get(ROUTES).json()["data"]
        self.assertEqual([row["warnings"] for row in listed], [["vehicle_insurance_expired"]])

    def test_driver_on_leave_today_refused(self) -> None:
        away, back = self.driver(), self.driver()
        self.on_leave(away)
        self.on_leave(back, start=self.today + DAY, end=self.today + DAY)

        self.assert_refused(self.allocate(self.route(), driver=away), "driver_id")
        self.assertEqual(self.allocate(self.route(), driver=back).status_code, status.HTTP_200_OK)

    def test_an_inactive_attendant_is_refused(self) -> None:
        response = self.allocate(
            self.route(), attendant=self.attendant(status=DriverStatus.INACTIVE)
        )

        self.assert_refused(response, "attendant_id")

    def test_driver_slot_requires_driver_role(self) -> None:
        self.assert_refused(self.allocate(self.route(), driver=self.attendant()), "driver_id")

    def test_attendant_slot_refuses_same_person_as_driver(self) -> None:
        driver = self.driver()

        together = self.allocate(self.route(), driver=driver, attendant=driver)
        later = self.allocate(self.route(driver=driver), attendant=driver)
        swapped = self.allocate(self.route(attendant=driver), driver=driver)

        self.assert_refused(together, "attendant_id")
        self.assert_refused(later, "attendant_id")
        self.assert_refused(swapped, "driver_id")

    def test_the_bus_can_change_while_the_standing_driver_is_away(self) -> None:
        driver = self.driver()
        self.on_leave(driver)
        route = self.route(driver=driver)

        response = self.allocate(route, vehicle=self.vehicle(), driver=driver)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["uncovered_reasons"], ["driver_on_leave"])

    def test_one_vehicle_may_serve_several_routes(self) -> None:
        vehicle = self.vehicle()

        for _ in range(2):
            response = self.allocate(self.route(), vehicle=vehicle)
            self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_another_schools_vehicle_is_refused(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            foreign = VehicleFactory(tenant=other)

        response = self.allocate(self.route(), vehicle=foreign)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(response), {"vehicle_id"})


class AllocationLockTests(AllocationTestCase):
    """What changed between the caller's read and the lock decides (L52)."""

    def allocate_stale(self, field: str, row, **changes) -> None:
        route = self.route()
        with tenant_context(self.tenant.id):
            type(row).objects.filter(pk=row.pk).update(**changes)
            with self.assertRaises(DomainRuleViolation) as refused:
                allocate_route(
                    route=route,
                    changes={field: row},
                    actor_id=self.user.pk,
                    vehicles=reachable_vehicles(self.user),
                    drivers=reachable_drivers(self.user),
                    today=self.today,
                )
        self.assertIn(f"{field}_id", refused.exception.detail)

    def test_a_row_changed_since_it_was_read_is_refused(self) -> None:
        self.allow(*ALL_KEYS)
        self.allocate_stale("vehicle", self.vehicle(), status=VehicleStatus.RETIRED)
        self.allocate_stale("driver", self.driver(), status=DriverStatus.INACTIVE)
        self.allocate_stale("driver", self.driver(), transport_role=TransportRole.ATTENDANT)
        self.allocate_stale("attendant", self.attendant(), status=DriverStatus.INACTIVE)

    def test_a_row_moved_out_of_reach_since_it_was_read_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        driver = self.driver()
        # The same rows are accepted until they move.
        kept = self.allocate(
            self.route(campus=self.campus), vehicle=self.vehicle(campus=self.campus), driver=driver
        )
        self.assertEqual(kept.status_code, status.HTTP_200_OK, kept.json())

        self.allocate_stale("vehicle", self.vehicle(campus=self.campus), campus=elsewhere)
        with tenant_context(self.tenant.id):
            Staff.objects.filter(pk=driver.staff_id).update(campus=elsewhere)
        self.allocate_stale("driver", driver, license_type="LTV")

    def test_allocate_locks_the_route_then_the_vehicle_then_the_crew(self) -> None:
        self.allow(*ALL_KEYS)
        route = self.route()

        with CaptureQueriesContext(connection) as captured:
            response = self.allocate(
                route, vehicle=self.vehicle(), driver=self.driver(), attendant=self.attendant()
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(locked_tables(captured), ["routes", "vehicles", "drivers"])


class AllocationReachTests(AllocationTestCase):
    def test_out_of_scope_vehicle_id_in_allocate_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        route = self.route(campus=self.campus)

        vehicle = self.allocate(route, vehicle=self.vehicle(campus=elsewhere))
        driver = self.allocate(route, driver=self.driver(campus=elsewhere))
        shared = self.allocate(route, vehicle=self.vehicle())

        self.assertEqual(vehicle.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(vehicle), {"vehicle_id"})
        self.assertEqual(driver.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(driver), {"driver_id"})
        self.assertEqual(shared.status_code, status.HTTP_200_OK, shared.json())

    def test_an_unchanged_slot_may_be_sent_back_by_a_caller_who_cannot_read_it(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        standing = self.driver(campus=elsewhere)
        route = self.route(campus=self.campus, driver=standing)

        kept = self.allocate(route, vehicle=self.vehicle(), driver=standing)
        moved_slot = self.allocate(route, attendant=standing)

        self.assertEqual(kept.status_code, status.HTTP_200_OK, kept.json())
        self.assertEqual(moved_slot.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(moved_slot), {"attendant_id"})

    def test_route_crew_do_not_see_why_the_driver_is_unavailable(self) -> None:
        crew = UserFactory(tenant=self.tenant)
        grant(crew, VIEW)
        self.allow(*ALL_KEYS)
        driver = self.driver(license_expiry=self.today - DAY)
        self.on_leave(driver)
        route = self.route(driver=driver, attendant=self.attendant(user=crew))
        url = f"{ROUTES}/{route.pk}"

        managed = self.client.get(url).json()["data"]["uncovered_reasons"]
        authenticate(self.client, crew)
        own = self.client.get(url).json()["data"]["uncovered_reasons"]

        self.assertEqual(set(managed), {"no_vehicle", "driver_license_expired", "driver_on_leave"})
        self.assertEqual(own, ["no_vehicle", "driver_unavailable"])


class UncoveredReasonsTests(AllocationTestCase):
    def reasons(self, *routes: Route, on=None):
        with tenant_context(self.tenant.id):
            loaded = Route.objects.select_related("vehicle", "driver__staff").filter(
                pk__in=[route.pk for route in routes]
            )
            return uncovered_reasons(list(loaded), on=on or self.today)

    def test_each_reason(self) -> None:
        good = {"vehicle": self.vehicle(), "driver": self.driver()}
        away = self.driver()
        self.on_leave(away)
        cases = [
            ({}, ["no_vehicle", "no_driver"]),
            (good, []),
            (
                {**good, "vehicle": self.vehicle(status=VehicleStatus.IN_MAINTENANCE)},
                ["vehicle_in_maintenance"],
            ),
            ({**good, "vehicle": self.vehicle(status=VehicleStatus.RETIRED)}, ["vehicle_retired"]),
            (
                {**good, "driver": self.driver(status=DriverStatus.INACTIVE)},
                ["driver_inactive"],
            ),
            (
                {**good, "driver": self.driver(license_expiry=self.today - DAY)},
                ["driver_license_expired"],
            ),
            ({**good, "driver": self.attendant()}, ["driver_wrong_role"]),
            ({**good, "driver": away}, ["driver_on_leave"]),
            ({"status": RouteStatus.INACTIVE}, []),
        ]

        for fields, expected in cases:
            with self.subTest(expected=expected):
                route = self.route(**fields)
                self.assertEqual(self.reasons(route)[route.pk], expected)

    def test_papers_are_not_warned_of_on_a_route_or_vehicle_out_of_use(self) -> None:
        expired = {"insurance_expiry": self.today - DAY, "fitness_expiry": self.today - DAY}
        warned = self.route(vehicle=self.vehicle(status=VehicleStatus.IN_MAINTENANCE, **expired))
        quiet = [
            self.route(vehicle=self.vehicle(status=VehicleStatus.RETIRED, **expired)),
            self.route(vehicle=self.vehicle(**expired), status=RouteStatus.INACTIVE),
            self.route(),
        ]
        with tenant_context(self.tenant.id):
            found = route_warnings(list(Route.objects.select_related("vehicle")), on=self.today)

        both = ["vehicle_insurance_expired", "vehicle_fitness_expired"]
        self.assertEqual(found.pop(warned.pk), both)
        self.assertEqual(found, {route.pk: [] for route in quiet})

    def test_uncovered_reasons_query_count_is_constant(self) -> None:
        for _ in range(3):
            self.route(vehicle=self.vehicle(), driver=self.driver())
        with tenant_context(self.tenant.id):
            routes = list(Route.objects.select_related("vehicle", "driver__staff"))
            with self.assertNumQueries(1):
                uncovered_reasons(routes, on=self.today)
