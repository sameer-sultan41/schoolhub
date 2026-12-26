"""`GET /inventory/insights/maintenance`."""

from __future__ import annotations

import datetime
from decimal import Decimal
from typing import Any

from django.db import connection
from django.test import SimpleTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.insights.maintenance import months_before
from apps.inventory_assets.insights.tests.base import MAINTENANCE, InsightTestCase
from apps.inventory_assets.models import Asset, AssetStatus
from apps.inventory_assets.reports.tests.base import utc
from apps.inventory_assets.tests.factories import (
    asset,
    disposed_asset,
    finished_repair,
    maintenance,
    repair_in_progress,
)


class MaintenanceInsightTests(InsightTestCase):
    def tagged(self, tag: str, purchase_cost: str | None = None, **fields) -> Asset:
        cost = None if purchase_cost is None else Decimal(purchase_cost)
        return asset(self.tenant, campus=self.campus, asset_tag=tag, purchase_cost=cost, **fields)

    def repaired(self, item: Asset, *costs: str | None, at=None, **fields) -> None:
        """One completed repair for each cost."""
        for cost in costs:
            finished_repair(
                self.tenant,
                asset=item,
                finished_at=at or utc(6, 1),
                cost=None if cost is None else Decimal(cost),
                **fields,
            )

    def flagged(self, **params) -> dict[str, dict[str, Any]]:
        return {row["asset_tag"]: row for row in self.rows(MAINTENANCE, **params)}

    def test_a_row_states_its_figures_and_each_rule_it_matched(self) -> None:
        both = self.tagged("BOTH", "1000.00", name="Projector")
        self.repaired(both, "200.00", "200.00", "200.00")
        self.repaired(self.tagged("COUNT", "1000.00"), "10.00", None, "20.00")
        self.repaired(self.tagged("COST", "1000.00"), "700.00")
        self.repaired(self.tagged("NEITHER", "1000.00"), "100.00", "100.00")

        rows = self.flagged()

        self.assertEqual(
            rows["BOTH"],
            {
                "asset_id": str(both.pk),
                "asset_tag": "BOTH",
                "name": "Projector",
                "campus_id": str(self.campus.pk),
                "campus": self.campus.name,
                "matched_rules": ["repair_count", "repair_cost"],
                "repair_count": 3,
                "repair_cost": "600.00",
                "purchase_cost": "1000.00",
                "repair_cost_ratio": "0.6000",
            },
        )
        self.assertEqual(
            {tag: (row["matched_rules"], row["repair_cost"]) for tag, row in rows.items()},
            {
                "BOTH": (["repair_count", "repair_cost"], "600.00"),
                "COUNT": (["repair_count"], "30.00"),
                "COST": (["repair_cost"], "700.00"),
            },
        )

    def test_asset_with_no_purchase_cost_uses_the_repair_count_only(self) -> None:
        self.repaired(self.tagged("NO-COST-3"), "10.00", "10.00", "10.00")
        self.repaired(self.tagged("NO-COST-2"), "9000.00", "9000.00")
        self.repaired(self.tagged("FREE-2", "0.00"), "9000.00", "9000.00")
        self.repaired(self.tagged("FREE-3", "0.00"), "10.00", "10.00", "10.00")

        rows = self.flagged()

        self.assertEqual(
            {
                tag: (row["matched_rules"], row["purchase_cost"], row["repair_cost_ratio"])
                for tag, row in rows.items()
            },
            {
                "NO-COST-3": (["repair_count"], None, None),
                "FREE-3": (["repair_count"], "0.00", None),
            },
        )

    def test_exactly_half_the_purchase_cost_is_not_flagged(self) -> None:
        self.repaired(self.tagged("HALF", "1000.00"), "250.00", "250.00")
        self.repaired(self.tagged("OVER", "1000.00"), "250.00", "250.01")

        self.assertEqual(list(self.flagged()), ["OVER"])

    def test_tax_is_not_part_of_the_repair_cost(self) -> None:
        self.repaired(self.tagged("TAXED", "1000.00"), "450.00", tax_amount=Decimal("90.00"))
        self.repaired(self.tagged("OVER", "1000.00"), "510.00", tax_amount=Decimal("90.00"))

        rows = self.flagged()

        self.assertEqual({tag: row["repair_cost"] for tag, row in rows.items()}, {"OVER": "510.00"})

    def test_only_completed_repairs_count(self) -> None:
        for tag, extra in (
            ("SERVICE", {"maintenance_type": "service"}),
            ("INSPECTION", {"maintenance_type": "inspection"}),
            ("CALIBRATION", {"maintenance_type": "calibration"}),
            ("DELETED", {"deleted_at": timezone.now()}),
            ("REPAIR", {}),
        ):
            item = self.tagged(tag, "100.00")
            self.repaired(item, "1.00", "1.00")
            self.repaired(item, "90.00", **extra)
        scheduled = self.tagged("SCHEDULED")
        self.repaired(scheduled, "1.00", "1.00")
        maintenance(self.tenant, asset=scheduled)
        started = self.tagged("STARTED", status=AssetStatus.UNDER_MAINTENANCE)
        self.repaired(started, "1.00", "1.00")
        repair_in_progress(self.tenant, asset=started)

        self.assertEqual(list(self.flagged()), ["REPAIR"])

    def test_the_window_is_the_last_12_months_of_the_schools_own_days(self) -> None:
        # In Karachi the window opens on 1 July 2025, which is 19:00 UTC on 30 June.
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        opens = datetime.datetime(2025, 6, 30, 19, tzinfo=datetime.UTC)
        before = opens - datetime.timedelta(seconds=1)
        for tag, first in (("INSIDE", opens), ("OUTSIDE", before)):
            item = self.tagged(tag)
            self.repaired(item, "1.00", "1.00")
            self.repaired(item, "1.00", at=first)

        self.assertEqual(list(self.flagged()), ["INSIDE"])

    def test_disposed_lost_and_deleted_assets_are_left_out(self) -> None:
        gone = disposed_asset(self.tenant, campus=self.campus, asset_tag="DISPOSED")
        for item in (
            gone,
            self.tagged("LOST", status=AssetStatus.LOST),
            self.tagged("DELETED", deleted_at=timezone.now()),
            self.tagged("ASSIGNED", status=AssetStatus.ASSIGNED),
        ):
            self.repaired(item, "1.00", "1.00", "1.00")

        self.assertEqual(list(self.flagged()), ["ASSIGNED"])

    def test_the_most_repaired_comes_first_then_the_costliest(self) -> None:
        self.repaired(self.tagged("3-CHEAP"), "1.00", "1.00", "1.00")
        self.repaired(self.tagged("1-DEAR", "100.00"), "900.00")
        self.repaired(self.tagged("4"), "1.00", "1.00", "1.00", "1.00")
        self.repaired(self.tagged("3-DEAR"), "5.00", "5.00", "5.00")

        self.assertEqual(list(self.flagged()), ["4", "3-DEAR", "3-CHEAP", "1-DEAR"])
        self.assertEqual(list(self.flagged(page_size=2, page=2)), ["3-CHEAP", "1-DEAR"])

    def test_query_count_is_constant(self) -> None:
        def query_count(rows: int) -> int:
            with CaptureQueriesContext(connection) as queries:
                self.assertEqual(len(self.rows(MAINTENANCE)), rows)
            return len(queries)

        self.repaired(self.tagged("FIRST"), "1.00", "1.00", "1.00")
        query_count(1)  # Fills the permission and feature caches.
        one = query_count(1)
        for number in range(3):
            self.repaired(self.tagged(f"MORE-{number}"), "1.00", "1.00", "1.00")

        self.assertEqual(query_count(4), one)


class MonthsBeforeTests(SimpleTestCase):
    def test_a_missing_day_becomes_the_last_of_its_month(self) -> None:
        for day, expected in (
            (datetime.date(2026, 6, 30), datetime.date(2025, 6, 30)),
            (datetime.date(2028, 2, 29), datetime.date(2027, 2, 28)),
        ):
            with self.subTest(day=day):
                self.assertEqual(months_before(day, 12), expected)
