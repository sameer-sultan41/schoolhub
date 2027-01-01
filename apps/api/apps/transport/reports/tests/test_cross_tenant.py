"""Each transport report covers the caller's own school only (ADR-0003)."""

from __future__ import annotations

import datetime

from apps.fees_finance.tests.charge_base import SEP
from apps.transport.models import MaintenanceStatus
from apps.transport.reports import builders
from apps.transport.tests.factories import (
    VehicleFactory,
    VehicleMaintenanceFactory,
    authenticate,
    grant,
)
from apps.transport.tests.test_charges import SEP_END, RiderBillingTestCase
from core.tenancy.context import tenant_context

REPORTS = "/api/v1/transport-reports"
PERIOD = {"start_date": SEP.isoformat(), "end_date": SEP_END.isoformat()}


class ReportIsolationTests(RiderBillingTestCase):
    """Two schools with the same records: a rider, a route, and a bus that had work done."""

    def setUp(self) -> None:
        self.schools = [self.school(), self.school()]

    def school(self) -> tuple:
        """The school's user, and the row each report must give them."""
        super().setUp()
        grant(self.user, "transport.report.view", "transport.report.export")
        self.ride()
        with tenant_context(self.tenant.id):
            bus = VehicleFactory(tenant=self.tenant)
            VehicleMaintenanceFactory(
                tenant=self.tenant,
                vehicle=bus,
                status=MaintenanceStatus.COMPLETED,
                performed_on=SEP + datetime.timedelta(days=4),
            )
        return self.user, {
            builders.FLEET_REGISTER: ("vehicle_id", str(bus.pk)),
            builders.ROUTE_UTILIZATION: ("route_id", str(self.line.pk)),
            builders.MAINTENANCE_COST: ("vehicle_id", str(bus.pk)),
            builders.BILLING_RECONCILIATION: ("student_id", str(self.student.pk)),
        }

    def test_each_report_lists_the_callers_school_only(self) -> None:
        for user, expected in self.schools:
            self.assertEqual(set(expected), set(builders.KINDS))
            authenticate(self.client, user)
            for kind, (field, own) in expected.items():
                with self.subTest(kind=kind, user=user.pk):
                    response = self.client.get(f"{REPORTS}/{kind}", PERIOD)
                    self.assertEqual(response.status_code, 200, response.content)
                    self.assertEqual([row[field] for row in response.json()["data"]], [own])

    def test_another_schools_export_is_404(self) -> None:
        (owner, _), (outsider, _) = self.schools
        authenticate(self.client, owner)
        queued = self.client.post(f"{REPORTS}/fleet-register:export", {}, format="json")
        self.assertEqual(queued.status_code, 202, queued.content)
        url = f"{REPORTS}/exports/{queued.json()['data']['job_id']}:download"

        # Not run yet, so its owner finds it (409).
        self.assertEqual(self.client.post(url).status_code, 409)
        authenticate(self.client, outsider)
        self.assertEqual(self.client.post(url).status_code, 404)
