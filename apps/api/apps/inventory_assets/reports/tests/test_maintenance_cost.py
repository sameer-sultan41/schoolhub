"""`GET /inventory/reports/maintenance-cost`."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from django.utils import timezone

from apps.inventory_assets.models import AssetMaintenance, MaintenanceStatus
from apps.inventory_assets.reports.services import MAINTENANCE_COST
from apps.inventory_assets.reports.tests.base import EDGE_DAY, EDGES, ReportTestCase, utc
from apps.inventory_assets.tests.factories import (
    asset,
    finished_repair,
    maintenance,
    repair_in_progress,
)
from core.tenancy.context import tenant_context

JUNE = {"date_from": "2026-06-01", "date_to": "2026-06-30"}


class MaintenanceCostReportTests(ReportTestCase):
    def tagged(self, tag: str):
        return asset(self.tenant, campus=self.campus, asset_tag=tag)

    def repaired(self, tag_or_asset, start, end, **fields) -> AssetMaintenance:
        """A completed repair of the asset, or of a new one with this tag."""
        row = self.tagged(tag_or_asset) if isinstance(tag_or_asset, str) else tag_or_asset
        return finished_repair(self.tenant, asset=row, started_at=start, finished_at=end, **fields)

    def days(self, **params) -> list[tuple]:
        return self.columns(MAINTENANCE_COST, "asset_tag", "days_out_of_service", **params)

    def test_maintenance_cost_and_days_out_of_service_by_asset(self) -> None:
        twice = self.tagged("A-1")
        cost, tax = Decimal("100.00"), Decimal("10.00")
        self.repaired(twice, utc(6, 2, 0), utc(6, 4, 0), cost=cost, tax_amount=tax)
        self.repaired(twice, utc(6, 10, 0), utc(6, 11, 12), cost=Decimal("50.25"))
        # Started before the period: only its days in June count.
        self.repaired("A-2", utc(5, 25, 0), utc(6, 3, 0), cost=Decimal("20.00"))
        # Finished after it: out of service in June, completed and paid for in July.
        self.repaired("A-3", utc(6, 28, 0), utc(7, 5, 0), cost=Decimal("999.00"))
        self.repaired("A-4", utc(5, 1, 0), utc(5, 3, 0), cost=Decimal("999.00"))
        maintenance(self.tenant, asset=self.tagged("A-5"))

        body = self.report(MAINTENANCE_COST, **JUNE)

        columns = ("asset_tag", "completed_repairs", "cost", "tax", "days_out_of_service")
        self.assertEqual(
            [tuple(row[column] for column in columns) for row in body["data"]],
            [
                ("A-1", 2, "150.25", "10.00", "3.5"),
                ("A-2", 1, "20.00", "0.00", "2.0"),
                ("A-3", 0, "0.00", "0.00", "3.0"),
            ],
        )
        self.assertEqual(body["meta"]["totals"], {"cost": "170.25", "tax": "10.00"})

    def test_overlapping_repairs_count_once(self) -> None:
        overlapping, nested = self.tagged("A-1"), self.tagged("A-2")
        self.repaired(overlapping, utc(6, 1, 0), utc(6, 4, 0))
        self.repaired(overlapping, utc(6, 3, 0), utc(6, 6, 0))
        self.repaired(nested, utc(6, 1, 0), utc(6, 9, 0))
        self.repaired(nested, utc(6, 2, 0), utc(6, 3, 0))
        self.repaired(nested, utc(6, 8, 0), utc(6, 10, 0))

        self.assertEqual(self.days(), [("A-1", "5.0"), ("A-2", "9.0")])

    def test_a_staff_fault_report_counts_from_when_it_was_made(self) -> None:
        reported = self.repaired("A-1", utc(6, 12, 0), utc(6, 13, 0), reported_by=uuid.uuid4())
        planned = self.repaired("A-2", utc(6, 12, 0), utc(6, 13, 0))
        with tenant_context(self.tenant.id):
            AssetMaintenance.objects.filter(pk__in=[reported.pk, planned.pk]).update(
                created_at=utc(6, 10, 0)
            )

        self.assertEqual(self.days(), [("A-1", "3.0"), ("A-2", "1.0")])

    def test_an_open_repair_counts_until_now(self) -> None:
        started = timezone.now() - datetime.timedelta(days=2, hours=12)
        repair_in_progress(self.tenant, asset=self.tagged("A-1"), started_at=started)

        self.assertEqual(self.days(), [("A-1", "2.5")])
        # The rest of a period that has not ended yet is not time out of service.
        next_year = str(timezone.now().date() + datetime.timedelta(days=365))
        self.assertEqual(self.days(date_to=next_year), [("A-1", "2.5")])

    def test_canceled_maintenance_is_left_out(self) -> None:
        self.repaired("A-1", utc(6, 1, 0), utc(6, 2, 0))
        maintenance(
            self.tenant,
            asset=self.tagged("A-2"),
            status=MaintenanceStatus.CANCELED,
            started_at=utc(6, 1, 0),
        )

        self.assertEqual(self.days(), [("A-1", "1.0")])

    def test_the_period_holds_both_of_its_local_days(self) -> None:
        self.use_karachi_time()
        for name, moment in EDGES.items():
            self.repaired(name, moment, moment)

        self.assertEqual(
            self.columns(MAINTENANCE_COST, "asset_tag", "completed_repairs", **EDGE_DAY),
            [("first moment", 1), ("last second", 1)],
        )
