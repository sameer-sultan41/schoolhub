"""Rules every transport route shares: the module flag and binding the school from a token."""

from __future__ import annotations

import uuid

from rest_framework import status

from apps.transport.tests.base import TransportAPITestCase
from apps.transport.tests.factories import (
    CampusFactory,
    DriverFactory,
    RouteFactory,
    StaffFactory,
    TenantFactory,
    VehicleFactory,
    VehicleMaintenanceFactory,
    disable_feature,
    jwt_only_client,
)
from core.rbac.registry import registry
from core.tenancy.context import tenant_context

RIDES = "/api/v1/student-transport-assignments"
READS = (
    "/api/v1/transport-settings",
    "/api/v1/transport-settings/fee-heads",
    "/api/v1/vehicles",
    "/api/v1/drivers",
    "/api/v1/routes",
    RIDES,
    "/api/v1/transport-settings/expense-categories",
    "/api/v1/vehicle-maintenance",
    "/api/v1/vehicle-maintenance/expense-categories",
    "/api/v1/transport-reports/fleet-register",
)


class TransportAccessTests(TransportAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(
            "students.student.view", *(spec.key for spec in registry.for_module("transport"))
        )

    def test_every_route_is_refused_while_the_module_is_off(self) -> None:
        disable_feature(self.tenant, "module.transport")
        row = uuid.uuid4()
        writes = (
            self.client.post("/api/v1/vehicles", {}, format="json"),
            self.client.patch(f"/api/v1/vehicles/{row}", {}, format="json"),
            self.client.post(f"/api/v1/vehicles/{row}:retire"),
            self.client.post("/api/v1/drivers", {}, format="json"),
            self.client.patch(f"/api/v1/drivers/{row}", {}, format="json"),
            self.client.post("/api/v1/routes", {}, format="json"),
            self.client.patch(f"/api/v1/routes/{row}", {}, format="json"),
            self.client.delete(f"/api/v1/routes/{row}"),
            self.client.post(f"/api/v1/routes/{row}:allocate", {}, format="json"),
            self.client.post(f"/api/v1/routes/{row}:reorder-stops", {}, format="json"),
            self.client.post(f"/api/v1/routes/{row}:report-delay", {}, format="json"),
            self.client.get(f"/api/v1/routes/{row}/route-stops"),
            self.client.get(f"/api/v1/routes/{row}/manifest"),
            self.client.post("/api/v1/transport-reports/fleet-register:export"),
            self.client.post(f"/api/v1/transport-reports/exports/{row}:download"),
            self.client.post(f"/api/v1/routes/{row}/route-stops", {}, format="json"),
            self.client.post(f"/api/v1/students/{row}:assign-transport", {}, format="json"),
            self.client.post(f"{RIDES}:bulk-assign", {}, format="json"),
            self.client.get(f"{RIDES}:copy-riders"),
            self.client.post(f"{RIDES}:copy-riders", {}, format="json"),
            self.client.post(f"{RIDES}/{row}:end", {}, format="json"),
            self.client.post(f"{RIDES}/{row}:approve", {}, format="json"),
            self.client.post(f"{RIDES}/{row}:reject", {}, format="json"),
            self.client.delete(f"{RIDES}/{row}"),
            self.client.post("/api/v1/vehicle-maintenance", {}, format="json"),
            self.client.patch(f"/api/v1/vehicle-maintenance/{row}", {}, format="json"),
            self.client.post(f"/api/v1/vehicle-maintenance/{row}:start", {}, format="json"),
            self.client.post(f"/api/v1/vehicle-maintenance/{row}:complete", {}, format="json"),
            self.client.post(f"/api/v1/vehicle-maintenance/{row}:cancel"),
            self.client.post(f"/api/v1/vehicle-maintenance/{row}:correct-odometer"),
        )

        for response in (*(self.client.get(path) for path in READS), *writes):
            with self.subTest(path=response.request["PATH_INFO"]):
                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_a_bearer_token_alone_binds_the_school(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            vehicle = VehicleFactory(tenant=other)
            driver = DriverFactory(
                tenant=other,
                staff=StaffFactory(tenant=other, campus=CampusFactory(tenant=other)),
            )
            route = RouteFactory(tenant=other)
            job = VehicleMaintenanceFactory(tenant=other, vehicle=vehicle)
        client = jwt_only_client(self.user)

        for path in READS:
            with self.subTest(path=path):
                self.assertEqual(client.get(path).status_code, status.HTTP_200_OK)
        for path in (
            f"/api/v1/vehicles/{vehicle.pk}",
            f"/api/v1/drivers/{driver.pk}",
            f"/api/v1/routes/{route.pk}",
            f"/api/v1/routes/{route.pk}/route-stops",
            f"/api/v1/vehicle-maintenance/{job.pk}",
            f"/api/v1/routes/{route.pk}/manifest?shift=morning",
        ):
            with self.subTest(path=path):
                self.assertEqual(client.get(path).status_code, status.HTTP_404_NOT_FOUND)
