"""A school with a campus, a bus and crew, for the route and stop tests."""

from __future__ import annotations

import re

from apps.transport.models import Driver, Route, RouteStop, TransportRole, Vehicle
from apps.transport.tests.base import TransportAPITestCase
from apps.transport.tests.factories import (
    CampusFactory,
    DriverFactory,
    RouteFactory,
    RouteStopFactory,
    StaffFactory,
    VehicleFactory,
)
from core.tenancy.context import tenant_context

ROUTES = "/api/v1/routes"
VIEW = "transport.route.view"
CREATE = "transport.route.create"
UPDATE = "transport.route.update"
DELETE = "transport.route.delete"
VEHICLE_VIEW = "transport.vehicle.view"
DRIVER_VIEW = "transport.driver.view"
ALL_KEYS = (VIEW, CREATE, UPDATE, DELETE, VEHICLE_VIEW, DRIVER_VIEW)


def locked_tables(captured) -> list[str]:
    """The tables whose rows a request locked, in the order it locked them."""
    return [
        re.search(r'FROM "(\w+)"', query["sql"])[1]
        for query in captured.captured_queries
        if re.search(r"FOR (NO KEY )?UPDATE", query["sql"])
    ]


class RouteTestCase(TransportAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.today = self.tenant.local_date()
        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)

    def route(self, *, tenant=None, **fields) -> Route:
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            return RouteFactory(tenant=tenant, **fields)

    def stop(self, route: Route, **fields) -> RouteStop:
        with tenant_context(route.tenant_id):
            return RouteStopFactory(tenant=route.tenant, route=route, **fields)

    def vehicle(self, **fields) -> Vehicle:
        with tenant_context(self.tenant.id):
            return VehicleFactory(tenant=self.tenant, **fields)

    def driver(self, *, campus=None, user=None, **fields) -> Driver:
        with tenant_context(self.tenant.id):
            staff = StaffFactory(
                tenant=self.tenant, campus=campus or self.campus, user_id=user.pk if user else None
            )
            return DriverFactory(tenant=self.tenant, staff=staff, **fields)

    def attendant(self, **fields) -> Driver:
        return self.driver(transport_role=TransportRole.ATTENDANT, **fields)

    def reload(self, row):
        with tenant_context(self.tenant.id):
            return type(row).objects.get(pk=row.pk)

    def listed(self, path: str = ROUTES, **params) -> list[str]:
        response = self.client.get(path, params)
        self.assertEqual(response.status_code, 200, response.json())
        return [row["id"] for row in response.json()["data"]]
