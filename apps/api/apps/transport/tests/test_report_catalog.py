"""The transport reports in the reporting catalog: the same rows as `/transport-reports`."""

from __future__ import annotations

import datetime
from decimal import Decimal

from rest_framework.test import APIClient

from apps.school_organization.models import Campus
from apps.student_management.models import Student
from apps.student_management.tests.factories import StudentFactory
from apps.transport.models import MaintenanceStatus, Vehicle, VehicleStatus
from apps.transport.reports.serializers import REPORT_ROW_SERIALIZERS
from apps.transport.scope import REPORT_VIEW
from apps.transport.tests.base import TransportAPITestCase
from apps.transport.tests.factories import (
    CampusFactory,
    UserFactory,
    VehicleFactory,
    VehicleMaintenanceFactory,
    disable_feature,
    enable_feature,
    grant_default_role,
    jwt_only_client,
)
from apps.transport.tests.test_charges import MONTHLY, RiderBillingTestCase
from core.reports.tests.parity import CatalogParityTests, ParityCase, TileCase
from core.reports.tiles import TileContext, tiles
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

CATALOG_URL = "/api/v1/reports"
HOME_URL = "/api/v1/dashboards/home"
SOURCE_URL = "/api/v1/transport-reports"
MID_SEP = datetime.date(2026, 9, 15)
SEPTEMBER = {"start_date": datetime.date(2026, 9, 1), "end_date": datetime.date(2026, 9, 30)}
TRANSPORT_REPORTS = [
    "transport.billing-reconciliation",
    "transport.fleet-register",
    "transport.maintenance-cost",
    "transport.route-utilization",
]


class TransportCatalogParityTests(CatalogParityTests, RiderBillingTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.here = self.campus
        self.today = self.tenant.local_date()
        with tenant_context(self.tenant.id):
            there = CampusFactory(tenant=self.tenant)
        zara, amina = self.students[:2]
        self.change(zara, first_name="Zara")
        self.change(amina, first_name="Amina", campus=there)
        # The first to ride is the last by name, so a cut before the sort would show.
        self._run(self.here, zara)
        # Ended since, so the seats taken on MID_SEP are not today's.
        self._run(there, amina, start=datetime.date(2026, 5, 1), end=datetime.date(2026, 9, 30))
        self.generate(self.structure)
        self._serviced(None)  # shared by every campus
        with tenant_context(self.tenant.id):
            VehicleFactory(tenant=self.tenant, campus=there, status=VehicleStatus.RETIRED)

    def _serviced(self, campus: Campus | None) -> Vehicle:
        """A vehicle whose one job was done today, and is due again today."""
        with tenant_context(self.tenant.id):
            vehicle = VehicleFactory(tenant=self.tenant, campus=campus)
            VehicleMaintenanceFactory(
                tenant=self.tenant,
                vehicle=vehicle,
                status=MaintenanceStatus.COMPLETED,
                performed_on=self.today,
                next_due_on=self.today,
                cost=Decimal("100.00"),
                tax_amount=Decimal("10.00"),
            )
        return vehicle

    def _run(self, campus: Campus, student: Student, **ride) -> None:
        """A row for every report, on ``campus``."""
        route = self.route(MONTHLY)
        self.change(route, campus=campus, vehicle=self._serviced(campus))
        self.ride(student, route=route, **ride)

    def add_rows(self) -> None:
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.here)
        self._run(self.here, student)

    def parity_cases(self) -> list[ParityCase]:
        place = {"campus": self.here.pk}
        vehicle = frozenset({"kind", "vehicle_id"})
        recent = {"start_date": self.today - datetime.timedelta(days=30), "end_date": self.today}
        return [
            ParityCase("transport.fleet-register", {}, {**place, "status": "active"}, vehicle),
            ParityCase(
                "transport.route-utilization",
                {"as_of": MID_SEP},
                place,
                frozenset({"kind", "route_id"}),
            ),
            ParityCase("transport.maintenance-cost", recent, place, vehicle),
            ParityCase(
                "transport.billing-reconciliation",
                SEPTEMBER,
                place,
                frozenset({"kind", "student_id"}),
            ),
        ]

    def tile_cases(self) -> list[TileCase]:
        def due(rows, totals) -> dict[str, int]:
            # Every job in this school was done today and is due again today.
            return {"maintenance_jobs_due": sum(row["jobs"] for row in rows)}

        done_today = ParityCase(
            "transport.maintenance-cost", {"start_date": self.today, "end_date": self.today}
        )
        return [TileCase("transport.maintenance-due", due, instead=done_today)]

    def _query(self, case: ParityCase) -> tuple[str, dict[str, str]]:
        """The source's report and its filters."""
        filters = {
            "on" if name == "as_of" else name: str(value) for name, value in case.filters.items()
        }
        return case.key.removeprefix("transport."), filters

    def source_rows(self, client, case):
        kind, filters = self._query(case)
        response = client.get(f"{SOURCE_URL}/{kind}", filters)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def request_source_export(self, client, case):
        kind, filters = self._query(case)
        return client.post(f"{SOURCE_URL}/{kind}:export", filters, format="json")

    def as_wire_rows(self, case, rows):
        kind, _ = self._query(case)
        return REPORT_ROW_SERIALIZERS[kind]([{**row, "kind": kind} for row in rows], many=True).data


class TransportCatalogRunTests(TransportAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.reports")

    def client_as(self, role: str) -> APIClient:
        user = UserFactory(tenant=self.tenant)
        grant_default_role(user, role)
        return jwt_only_client(user)

    def keys(self, client: APIClient, url: str) -> list[str]:
        response = client.get(url)
        self.assertEqual(response.status_code, 200, response.content)
        keys = [row["key"] for row in response.json()["data"]]
        return [key for key in keys if key.startswith("transport.")]

    def test_accountant_can_run_but_not_export_transport(self) -> None:
        report = f"{CATALOG_URL}/transport.fleet-register"
        admin, accountant = self.client_as("school_admin"), self.client_as("accountant")
        file = {"format": "csv"}
        self.assertEqual(admin.post(f"{report}:export", file, format="json").status_code, 202)

        self.assertEqual(self.keys(accountant, CATALOG_URL), TRANSPORT_REPORTS)
        self.assertEqual(accountant.post(f"{report}:run", {}, format="json").status_code, 200)
        refused = accountant.post(f"{report}:export", file, format="json")

        self.assertEqual(refused.status_code, 403, refused.content)
        self.assertEqual(refused.json()["error"]["code"], "permission_denied")

    def test_module_off_hides_the_reports_and_the_figure(self) -> None:
        manager = self.client_as("transport_manager")
        self.assertEqual(self.keys(manager, CATALOG_URL), TRANSPORT_REPORTS)
        self.assertEqual(self.keys(manager, HOME_URL), ["transport.maintenance-due"])

        disable_feature(self.tenant, "module.transport")

        self.assertEqual(self.keys(manager, CATALOG_URL), [])
        self.assertEqual(self.keys(manager, HOME_URL), [])
        refused = manager.post(f"{CATALOG_URL}/transport.fleet-register:run", {}, format="json")
        self.assertEqual(refused.status_code, 403)
        self.assertEqual(refused.json()["error"]["code"], "module_disabled")


class MaintenanceDueTileTests(TransportAPITestCase):
    def test_work_due_today_counts_and_work_due_tomorrow_does_not(self) -> None:
        self.allow(REPORT_VIEW)
        with tenant_context(self.tenant.id):
            for due in (datetime.date(2026, 10, 1), datetime.date(2026, 10, 2)):
                VehicleMaintenanceFactory(
                    tenant=self.tenant,
                    vehicle=VehicleFactory(tenant=self.tenant),
                    status=MaintenanceStatus.COMPLETED,
                    performed_on=datetime.date(2026, 7, 1),
                    next_due_on=due,
                )
        tile = tiles.get("transport.maintenance-due")

        # 02:00 on 1 October in Karachi is still 30 September in UTC.
        with (
            school_clock(self.tenant, datetime.datetime(2026, 10, 1, 2)),
            tenant_context(self.tenant.id),
        ):
            context = TileContext(user=self.user, tenant=self.tenant, view_key=tile.view_key)
            figures = tile.value(context)

        self.assertEqual(figures, {"maintenance_jobs_due": 1})
