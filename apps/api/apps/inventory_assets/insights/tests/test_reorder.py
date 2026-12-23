"""`GET /inventory/insights/reorder`."""

from __future__ import annotations

from typing import Any

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.insights.tests.base import REORDER, InsightTestCase
from apps.inventory_assets.models import (
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseOrderStatus,
    StockItem,
    StockItemStatus,
    StockMovement,
)
from apps.inventory_assets.reports.tests.base import moved, utc
from apps.inventory_assets.tests.factories import purchase_order, stock_item
from core.jobs.models import BackgroundJob
from core.tenancy.context import tenant_context


class ReorderInsightTests(InsightTestCase):
    def only_row(self) -> dict[str, Any]:
        rows = self.rows(REORDER)
        self.assertEqual(len(rows), 1, rows)
        return rows[0]

    def assert_row(self, row: dict[str, Any], **expected) -> None:
        self.assertEqual({name: row[name] for name in expected}, expected)

    def names(self, **params) -> list[str]:
        return [row["name"] for row in self.rows(REORDER, **params)]

    def on_order(self, item: StockItem, quantity, *, received=0, status="ordered") -> None:
        line = {"stock_item": item, "quantity": quantity, "received_quantity": received}
        purchase_order(self.tenant, lines=[line], status=PurchaseOrderStatus(status))

    def test_90_issued_in_90_days_with_10_left_is_10_days(self) -> None:
        item = self.stocked_item(100, name="Paper", sku="PAP-1", reorder_level=5)
        moved(item, "issue_out", 90, at=utc(5, 10))

        self.assertEqual(
            self.only_row(),
            {
                "stock_item_id": str(item.pk),
                "sku": "PAP-1",
                "name": "Paper",
                "unit": "pcs",
                "campus_id": str(self.campus.pk),
                "campus": self.campus.name,
                "current_quantity": "10.00",
                "reorder_level": "5.00",
                "on_order": "0.00",
                "net_use": "90.00",
                "history_days": 90,
                "insufficient_history": False,
                "average_daily_use": "1.0000",
                "days_until_empty": "10.0",
                # 30 days at 1 a day, plus the level of 5, less the 10 in stock.
                "suggested_quantity": 25,
            },
        )

    def test_item_with_under_30_days_history_is_marked_insufficient(self) -> None:
        new = self.stocked_item(40, name="29 days", at=utc(6, 1))
        moved(new, "issue_out", 30, at=utc(6, 10))
        known = self.stocked_item(40, name="30 days", at=utc(5, 31))
        moved(known, "issue_out", 30, at=utc(6, 10))
        stock_item(self.tenant, campus=self.campus, name="Never moved")

        rows = {row["name"]: row for row in self.rows(REORDER)}

        unknown = {
            "insufficient_history": True,
            "average_daily_use": None,
            "days_until_empty": None,
            "suggested_quantity": None,
        }
        self.assert_row(rows["29 days"], history_days=29, net_use="30.00", **unknown)
        self.assert_row(rows["Never moved"], history_days=0, net_use="0.00", **unknown)
        self.assert_row(
            rows["30 days"],
            history_days=30,
            insufficient_history=False,
            average_daily_use="1.0000",
            days_until_empty="10.0",
            suggested_quantity=20,
        )

    def test_returns_reduce_consumption(self) -> None:
        item = self.stocked_item(130)
        moved(item, "issue_out", 120, at=utc(5, 1))
        moved(item, "return_in", 30, at=utc(5, 2))

        # 40 are left, at (120 - 30) / 90 a day.
        self.assert_row(
            self.only_row(), net_use="90.00", average_daily_use="1.0000", days_until_empty="40.0"
        )

    def test_more_returned_than_issued_is_no_use(self) -> None:
        item = self.stocked_item(20, reorder_level=25)
        moved(item, "issue_out", 10, at=utc(4, 1, 13))
        moved(item, "return_in", 8, at=utc(5, 1))

        self.assert_row(
            self.only_row(),
            net_use="0.00",
            average_daily_use="0.0000",
            days_until_empty=None,
            # Back up to the level of 25 from the 18 in stock.
            suggested_quantity=7,
        )

    def test_only_issues_and_returns_are_use(self) -> None:
        item = self.stocked_item(100)
        moved(item, "issue_out", 9, at=utc(5, 1))
        moved(item, "adjustment", 50, at=utc(5, 2), increase=False, reason="Miscounted")

        self.assert_row(self.only_row(), net_use="9.00", average_daily_use="0.1000")

    def test_the_window_is_90_of_the_schools_own_days(self) -> None:
        # In Karachi the window opens on 2 April, which is 19:00 UTC on 1 April.
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        item = self.stocked_item(500, at=utc(3, 1))
        moved(item, "issue_out", 100, at=utc(4, 1, 18, 59, 59))
        moved(item, "issue_out", 7, at=utc(4, 1, 19))

        self.assert_row(self.only_row(), net_use="7.00", history_days=90)

    def test_on_order_reduces_the_suggestion(self) -> None:
        item = self.stocked_item(100, reorder_level=5)
        moved(item, "issue_out", 90, at=utc(5, 10))
        self.on_order(item, 10)
        self.on_order(item, 10, received=4, status="partially_received")
        # None of these is still to come.
        self.on_order(item, 50, status="draft")
        self.on_order(item, 50, status="canceled")
        self.on_order(item, 50, received=3, status="closed_short")
        self.on_order(item, 50, received=50, status="received")

        # 25 without an order, less the 10 and the 6 to come.
        self.assert_row(self.only_row(), on_order="16.00", suggested_quantity=9)

    def test_orders_not_yet_sent_are_on_order(self) -> None:
        item = self.stocked_item(1)
        self.on_order(item, 2, status="pending_approval")
        self.on_order(item, 3, status="approved")

        self.assert_row(self.only_row(), on_order="5.00")

    def test_the_suggestion_is_a_whole_number_and_never_negative(self) -> None:
        short = self.stocked_item(110, name="Short")
        moved(short, "issue_out", 100, at=utc(5, 10))
        plenty = self.stocked_item(1000, name="Plenty")
        moved(plenty, "issue_out", 90, at=utc(5, 10))

        rows = {row["name"]: row["suggested_quantity"] for row in self.rows(REORDER)}

        # 30 days at 100/90 is 33.33; less the 10 in stock is 23.33.
        self.assertEqual(rows, {"Short": 24, "Plenty": 0})

    def test_many_movements_and_orders_are_each_counted_once(self) -> None:
        item = self.stocked_item(100)
        for day in (1, 2, 3):
            moved(item, "issue_out", 30, at=utc(5, day))
            self.on_order(item, 4)

        self.assert_row(self.only_row(), net_use="90.00", on_order="12.00", days_until_empty="10.0")

    def test_inactive_and_deleted_items_are_left_out(self) -> None:
        self.stocked_item(1, name="Active")
        inactive = self.stocked_item(1, name="Inactive")
        deleted = self.stocked_item(1, name="Deleted")
        with tenant_context(self.tenant.id):
            StockItem.objects.filter(pk=inactive.pk).update(status=StockItemStatus.INACTIVE)
            StockItem.objects.filter(pk=deleted.pk).update(deleted_at=timezone.now())

        self.assertEqual(self.names(), ["Active"])

    def test_the_soonest_empty_comes_first_and_unknown_ones_last(self) -> None:
        # Made out of order, so the order of creation cannot pass for the right one.
        self.stocked_item(5, name="A new item", at=utc(6, 20))
        self.stocked_item(5, name="Unused B")
        self.stocked_item(5, name="Unused A")
        for name, stock in (("Later", 110), ("Soon", 95)):
            moved(self.stocked_item(stock, name=name), "issue_out", 90, at=utc(5, 1))

        expected = ["Soon", "Later", "Unused A", "Unused B", "A new item"]
        self.assertEqual(self.names(), expected)
        # The order holds across pages, so the database sorts and not the page.
        self.assertEqual(self.names(page_size=2, page=2), expected[2:4])

    def test_an_item_with_nothing_in_stock_is_empty_now(self) -> None:
        stock_item(self.tenant, campus=self.campus, name="A new item")
        self.stocked_item(5, name="Unused")
        moved(self.stocked_item(95, name="Soon"), "issue_out", 90, at=utc(5, 1))
        written_off = self.stocked_item(5, name="Written off")
        moved(written_off, "adjustment", 5, at=utc(5, 2), increase=False, reason="Miscounted")

        rows = self.rows(REORDER)

        # Neither "Written off" nor "A new item" has stock or use; only the first has a history.
        self.assertEqual(
            [(row["name"], row["net_use"], row["days_until_empty"]) for row in rows],
            [
                ("Written off", "0.00", "0.0"),
                ("Soon", "90.00", "5.0"),
                ("Unused", "0.00", None),
                ("A new item", "0.00", None),
            ],
        )

    def test_insight_creates_no_purchase_order(self) -> None:
        item = self.stocked_item(100, reorder_level=5)
        moved(item, "issue_out", 90, at=utc(5, 10))
        written = (PurchaseOrder, PurchaseOrderItem, StockMovement, BackgroundJob)

        def counts() -> list[int]:
            with tenant_context(self.tenant.id):
                return [model.objects.count() for model in written]

        before = counts()

        # The row does suggest an order, so there was something to draft.
        self.assert_row(self.only_row(), suggested_quantity=25)
        self.assertEqual(counts(), before)

    def test_query_count_is_constant(self) -> None:
        def query_count(rows: int) -> int:
            with CaptureQueriesContext(connection) as queries:
                self.assertEqual(len(self.rows(REORDER)), rows)
            return len(queries)

        self.stocked_item(5)
        query_count(1)  # Fills the permission and feature caches.
        one = query_count(1)
        for _ in range(3):
            item = self.stocked_item(5)
            moved(item, "issue_out", 1, at=utc(5, 1))
            self.on_order(item, 1)

        self.assertEqual(query_count(4), one)
