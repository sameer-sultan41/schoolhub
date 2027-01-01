"""`/routes`: the route register (transport.md §5.3)."""

from __future__ import annotations

from unittest import mock

from django.db import IntegrityError, connection, transaction
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.transport.models import DriverStatus, Route, RouteStop
from apps.transport.route_stops.services import lock_route
from apps.transport.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.transport.tests.route_base import (
    ALL_KEYS,
    CREATE,
    DELETE,
    ROUTES,
    UPDATE,
    VEHICLE_VIEW,
    RouteTestCase,
    locked_tables,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class RouteTests(RouteTestCase):
    def create(self, **fields):
        return self.client.post(ROUTES, {"name": "Canal Road", **fields}, format="json")

    def patch(self, route: Route, **fields):
        return self.client.patch(f"{ROUTES}/{route.pk}", fields, format="json")

    def test_create_and_read_back(self) -> None:
        self.allow(*ALL_KEYS)

        response = self.create(shift="morning", default_fee_amount="3000.00")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual((data["shift"], data["default_fee_amount"]), ("morning", "3000.00"))
        self.assertEqual(data["uncovered_reasons"], ["no_vehicle", "no_driver"])
        read = self.client.get(f"{ROUTES}/{data['id']}").json()["data"]
        self.assertEqual(read, data)
        self.assertTrue(AuditLog.objects.filter(resource_id=data["id"], action="create").exists())

    def test_each_write_needs_its_own_key(self) -> None:
        route = self.route()
        writes = {
            CREATE: self.create,
            UPDATE: lambda: self.patch(route, code="G1"),
            DELETE: lambda: self.client.delete(f"{ROUTES}/{route.pk}"),
        }

        for key, write in writes.items():
            with self.subTest(key=key):
                user = UserFactory(tenant=self.tenant)
                authenticate(self.client, user)
                grant(user, *(other for other in ALL_KEYS if other != key))
                self.assertEqual(write().status_code, status.HTTP_403_FORBIDDEN)

                grant(user, key)
                self.assertIn(write().status_code, (200, 201, 204))

    def test_name_is_unique_per_school(self) -> None:
        self.allow(*ALL_KEYS)
        self.route(name="Canal Road")
        other = self.route(name="Garden Town")
        self.route(tenant=TenantFactory(), name="Model Town")

        self.assertEqual(self.create().status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(self.patch(other, name="Canal Road").status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(self.create(name="Model Town").status_code, status.HTTP_201_CREATED)

    def test_negative_fee_refused(self) -> None:
        self.allow(*ALL_KEYS)

        response = self.create(default_fee_amount="-1.00")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(response), {"default_fee_amount"})
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.route(default_fee_amount="-1.00")

    def test_the_crew_is_not_writable_by_patch(self) -> None:
        self.allow(*ALL_KEYS)
        route = self.route()

        self.patch(route, vehicle_id=str(self.vehicle().pk))

        self.assertIsNone(self.reload(route).vehicle_id)

    def test_delete_takes_the_stops_with_it(self) -> None:
        self.allow(*ALL_KEYS)
        route = self.route()
        self.stop(route)

        response = self.client.delete(f"{ROUTES}/{route.pk}")

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(self.listed(), [])
        with tenant_context(self.tenant.id):
            self.assertFalse(RouteStop.objects.alive().filter(route=route).exists())


class RouteScopeTests(RouteTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.driver_user = UserFactory(tenant=self.tenant)

    def test_driver_with_scope_all_sees_only_own_route(self) -> None:
        grant(self.driver_user, "transport.route.view", scope=RecordScope.ALL)
        own = self.route(driver=self.driver(user=self.driver_user))
        other = self.route(driver=self.driver())
        self.route()
        authenticate(self.client, self.driver_user)

        self.assertEqual(self.listed(), [str(own.pk)])
        self.assertEqual(
            self.client.get(f"{ROUTES}/{other.pk}").status_code, status.HTTP_404_NOT_FOUND
        )
        self.assertEqual(
            self.client.get(f"{ROUTES}/{other.pk}/route-stops").status_code,
            status.HTTP_404_NOT_FOUND,
        )

    def test_attendant_sees_own_route(self) -> None:
        grant(self.driver_user, "transport.route.view")
        own = self.route(attendant=self.attendant(user=self.driver_user))
        self.route()
        authenticate(self.client, self.driver_user)

        self.assertEqual(self.listed(), [str(own.pk)])

    def test_the_assigned_scope_is_ones_own_routes_and_their_vehicles(self) -> None:
        keys = ("transport.route.view", VEHICLE_VIEW)
        grant(self.driver_user, *keys, scope=RecordScope.ASSIGNED)
        crew = self.driver(user=self.driver_user)
        bus = self.vehicle()
        driven = self.route(name="A", driver=crew, vehicle=bus)
        attended = self.route(name="B", attendant=crew)
        other = self.route(name="C", driver=self.driver(), vehicle=self.vehicle())
        authenticate(self.client, self.driver_user)

        self.assertEqual(self.listed(), [str(driven.pk), str(attended.pk)])
        self.assertEqual(self.client.get(f"{ROUTES}/{other.pk}").status_code, 404)
        self.assertEqual(self.listed("/api/v1/vehicles"), [str(bus.pk)])

        with tenant_context(self.tenant.id):
            type(crew).objects.filter(pk=crew.pk).update(status=DriverStatus.INACTIVE)
        self.assertEqual(self.listed(), [])
        self.assertEqual(self.listed("/api/v1/vehicles"), [])

    def test_a_report_reader_sees_every_route_within_that_keys_scope(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        mine = self.route(campus=self.campus)
        self.route(campus=elsewhere)
        grant(self.user, "transport.route.view")
        self.assertEqual(self.listed(), [])

        grant(
            self.user,
            "transport.report.view",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )

        self.assertEqual(self.listed(), [str(mine.pk)])

    def test_campus_scoped_manager_sees_campus_and_shared_routes(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        mine = self.route(name="A", campus=self.campus)
        shared = self.route(name="B")
        hidden = self.route(name="C", campus=elsewhere)

        self.assertEqual(self.listed(), [str(mine.pk), str(shared.pk)])
        self.assertEqual(
            self.client.get(f"{ROUTES}/{hidden.pk}").status_code, status.HTTP_404_NOT_FOUND
        )

    def test_campus_scoped_manager_cannot_change_a_shared_route(self) -> None:
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        shared = self.route()
        stop = self.stop(shared)
        url = f"{ROUTES}/{shared.pk}"

        for response in (
            self.client.patch(url, {"code": "X"}, format="json"),
            self.client.delete(url),
            self.client.post(f"{url}:allocate", {"vehicle_id": None}, format="json"),
            self.client.post(f"{url}:reorder-stops", {"stop_ids": [stop.pk]}, format="json"),
            self.client.post(f"{url}/route-stops", {"name": "New"}, format="json"),
            self.client.patch(f"{url}/route-stops/{stop.pk}", {"name": "New"}, format="json"),
            self.client.delete(f"{url}/route-stops/{stop.pk}"),
        ):
            with self.subTest(path=response.request["PATH_INFO"]):
                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_deactivated_crew_lose_sight_of_the_route(self) -> None:
        grant(self.driver_user, "transport.route.view")
        inactive = self.driver(user=self.driver_user, status=DriverStatus.INACTIVE)
        self.route(driver=inactive)
        self.route(attendant=inactive)
        authenticate(self.client, self.driver_user)

        self.assertEqual(self.listed(), [])

    def test_a_route_moved_out_of_reach_meanwhile_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        moved = self.route(campus=self.campus)
        stop = self.stop(moved)
        url = f"{ROUTES}/{moved.pk}"
        writes = [
            ("patch", url, {"code": "X"}),
            ("delete", url, None),
            ("post", f"{url}:allocate", {"vehicle_id": None}),
            ("post", f"{url}:reorder-stops", {"stop_ids": [str(stop.pk)]}),
            ("post", f"{url}/route-stops", {"name": "New"}),
            ("patch", f"{url}/route-stops/{stop.pk}", {"name": "New"}),
            ("delete", f"{url}/route-stops/{stop.pk}", None),
        ]

        def then_moved(route_id, assert_reach):
            Route.objects.filter(pk=route_id).update(campus=elsewhere)
            return lock_route(route_id, assert_reach)

        for method, path, body in writes:
            with (
                self.subTest(method=method, path=path),
                mock.patch("apps.transport.routes.viewset.lock_route", then_moved),
                mock.patch("apps.transport.route_stops.services.lock_route", then_moved),
            ):
                with tenant_context(self.tenant.id):
                    Route.objects.filter(pk=moved.pk).update(campus=self.campus)
                response = getattr(self.client, method)(path, body, format="json")
                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_every_write_locks_the_route_first(self) -> None:
        self.allow(*ALL_KEYS)
        route = self.route()
        stop = self.stop(route)
        url = f"{ROUTES}/{route.pk}"
        writes = [
            ("patch", url, {"code": "X"}),
            ("post", f"{url}/route-stops", {"name": "New"}),
            ("patch", f"{url}/route-stops/{stop.pk}", {"name": "Renamed"}),
            ("delete", f"{url}/route-stops/{stop.pk}", None),
            ("delete", url, None),
        ]

        for method, path, body in writes:
            with self.subTest(method=method, path=path):
                with CaptureQueriesContext(connection) as captured:
                    response = getattr(self.client, method)(path, body, format="json")
                self.assertIn(response.status_code, (200, 201, 204))
                self.assertEqual(locked_tables(captured)[:1], ["routes"])

    def test_portal_users_get_no_routes(self) -> None:
        grant(self.user, *ALL_KEYS, is_restricted_principal=True)

        self.assertEqual(self.client.get(ROUTES).status_code, status.HTTP_403_FORBIDDEN)


class RouteCrossTenantTests(RouteTestCase):
    def test_cross_tenant_route_and_stop_are_404(self) -> None:
        self.allow(*ALL_KEYS)
        foreign = self.route(tenant=TenantFactory())
        stop = self.stop(foreign)
        mine = self.route()
        url = f"{ROUTES}/{foreign.pk}"

        for response in (
            self.client.get(url),
            self.client.patch(url, {"code": "X"}, format="json"),
            self.client.delete(url),
            self.client.post(f"{url}:allocate", {}, format="json"),
            self.client.post(f"{url}:reorder-stops", {"stop_ids": [stop.pk]}, format="json"),
            self.client.get(f"{url}/route-stops"),
            self.client.post(f"{url}/route-stops", {"name": "New"}, format="json"),
            self.client.patch(f"{url}/route-stops/{stop.pk}", {"name": "New"}, format="json"),
            self.client.delete(f"{url}/route-stops/{stop.pk}"),
            # Another school's stop under one's own route.
            self.client.get(f"{ROUTES}/{mine.pk}/route-stops/{stop.pk}"),
        ):
            with self.subTest(path=response.request["PATH_INFO"]):
                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.listed(), [str(mine.pk)])
