"""`GET /inventory/reports/procurement` and `.../procurement-spend`."""

from __future__ import annotations

import datetime
from decimal import Decimal

from apps.inventory_assets.models import PurchaseOrder, PurchaseOrderStatus
from apps.inventory_assets.reports.services import PROCUREMENT, PROCUREMENT_SPEND
from apps.inventory_assets.reports.tests.base import (
    EDGE_DAY,
    EDGES,
    ReportTestCase,
    received,
    utc,
)
from apps.inventory_assets.tests.factories import (
    expense_category,
    purchase_invoice,
    purchase_order,
    stock_item,
    supplier,
)
from core.tenancy.context import tenant_context

JUNE = {"date_from": "2026-06-01", "date_to": "2026-06-30"}


class ProcurementTestCase(ReportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.item = stock_item(self.tenant, campus=self.campus)
        self.acme = supplier(self.tenant, name="Acme")

    def order(self, quantity, price, *, arrived=0, created_at=None, **fields) -> PurchaseOrder:
        """An order from Acme created on 2 June, unless the fields say more."""
        line = {
            "stock_item": self.item,
            "quantity": quantity,
            "unit_price": price,
            "received_quantity": arrived,
        }
        fields = {"supplier": self.acme, "status": PurchaseOrderStatus.RECEIVED} | fields
        order = purchase_order(self.tenant, campus=self.campus, lines=[line], **fields)
        with tenant_context(self.tenant.id):
            PurchaseOrder.objects.filter(pk=order.pk).update(created_at=created_at or utc(6, 2))
        return order

    def bill(self, order: PurchaseOrder, amount: str, **fields) -> None:
        purchase_invoice(self.tenant, purchase_order=order, amount=Decimal(amount), **fields)


class ProcurementReportTests(ProcurementTestCase):
    def test_procurement_groups_by_supplier_and_status(self) -> None:
        zenith = supplier(self.tenant, name="Zenith")
        self.bill(self.order(10, "2.50", arrived=10), "10.00")
        # Billed more than it received: never below 0, so it does not lower the group's 15.00.
        self.bill(self.order(4, "10.00", arrived=4), "50.00")
        self.order(10, "1.00", arrived=6, status=PurchaseOrderStatus.CLOSED_SHORT)
        self.order(1, "100.00", status=PurchaseOrderStatus.CANCELED)
        self.order(
            10, "3.00", arrived=4, supplier=zenith, status=PurchaseOrderStatus.PARTIALLY_RECEIVED
        )
        # Not placed yet: listed with what they would cost, and nothing to wait for.
        self.order(1, "7.00", status=PurchaseOrderStatus.DRAFT)
        self.order(1, "20.00", status=PurchaseOrderStatus.APPROVED)
        self.order(2, "4.00", status=PurchaseOrderStatus.ORDERED)
        self.order(1, "999.00", created_at=utc(5, 20))

        body = self.report(PROCUREMENT, **JUNE)

        columns = (
            "supplier",
            "status",
            "order_count",
            "ordered_value",
            "received_value",
            "outstanding_value",
            "received_not_billed",
        )
        self.assertEqual(
            [tuple(row[column] for column in columns) for row in body["data"]],
            [
                ("Acme", "approved", 1, "20.00", "0.00", "0.00", "0.00"),
                ("Acme", "canceled", 1, "100.00", "0.00", "0.00", "0.00"),
                ("Acme", "closed_short", 1, "10.00", "6.00", "0.00", "6.00"),
                ("Acme", "draft", 1, "7.00", "0.00", "0.00", "0.00"),
                ("Acme", "ordered", 1, "8.00", "0.00", "8.00", "0.00"),
                ("Acme", "received", 2, "65.00", "65.00", "0.00", "15.00"),
                ("Zenith", "partially_received", 1, "30.00", "12.00", "18.00", "12.00"),
            ],
        )
        self.assertEqual(
            body["meta"]["totals"],
            {
                # Without the draft, the approved and the canceled order.
                "ordered_value": "113.00",
                "received_value": "83.00",
                "outstanding_value": "26.00",
                "received_not_billed": "33.00",
            },
        )

    def test_both_procurement_reports_total_the_same_ordered_value(self) -> None:
        for price, status in enumerate(PurchaseOrderStatus, start=1):
            self.order(1, str(price), status=status)

        totals = {
            kind: self.report(kind, **JUNE)["meta"]["totals"]["ordered_value"]
            for kind in (PROCUREMENT, PROCUREMENT_SPEND)
        }

        self.assertEqual(totals[PROCUREMENT], totals[PROCUREMENT_SPEND])
        self.assertNotEqual(totals[PROCUREMENT], "0.00")

    def test_lead_time_runs_from_ordered_to_first_receipt(self) -> None:
        ordered_on = datetime.date(2026, 6, 1)
        in_two_parts = self.order(10, "1.00", arrived=10, order_date=ordered_on)
        received(in_two_parts, datetime.date(2026, 6, 9))
        received(in_two_parts, datetime.date(2026, 6, 5))
        in_one = self.order(10, "1.00", arrived=10, order_date=ordered_on)
        received(in_one, datetime.date(2026, 6, 8))
        # Without a receipt it has no lead time, and is not counted as zero days.
        self.order(10, "1.00", arrived=10, order_date=ordered_on)
        self.order(10, "1.00", status=PurchaseOrderStatus.ORDERED, order_date=ordered_on)

        # (4 + 7) / 2
        self.assertEqual(
            self.columns(PROCUREMENT, "status", "order_count", "average_lead_days"),
            [("ordered", 1, None), ("received", 3, "5.5")],
        )

    def test_the_period_holds_both_of_its_local_days(self) -> None:
        self.use_karachi_time()
        for price, moment in zip(("1.00", "2.00", "4.00", "8.00"), EDGES.values(), strict=True):
            self.order(1, price, created_at=moment)

        self.assertEqual(
            self.columns(PROCUREMENT, "order_count", "ordered_value", **EDGE_DAY), [(2, "6.00")]
        )


class ProcurementSpendReportTests(ProcurementTestCase):
    columns_read = ("expense_category", "ordered_value", "received_value", "billed_value")

    def test_spend_by_category_bills_by_the_invoices_own_category(self) -> None:
        books = expense_category(self.tenant, name="Books")
        cleaning = expense_category(self.tenant, name="Cleaning")
        ordered = self.order(10, "2.50", arrived=10, expense_category=books)
        self.bill(ordered, "8.00", expense_category=books)
        self.bill(ordered, "12.00", expense_category=cleaning)
        self.bill(self.order(4, "10.00", arrived=1), "5.00")
        # An order of another period, and its invoice.
        self.bill(self.order(1, "999.00", created_at=utc(5, 20)), "999.00")

        body = self.report(PROCUREMENT_SPEND, **JUNE)

        self.assertEqual(
            [tuple(row[column] for column in self.columns_read) for row in body["data"]],
            [
                ("Books", "25.00", "25.00", "8.00"),
                ("Cleaning", "0.00", "0.00", "12.00"),
                ("", "40.00", "10.00", "5.00"),
            ],
        )
        self.assertIsNone(body["data"][2]["expense_category_id"])
        self.assertEqual(
            body["meta"]["totals"],
            {"ordered_value": "65.00", "received_value": "35.00", "billed_value": "25.00"},
        )

    def test_spend_counts_only_orders_sent_to_the_supplier(self) -> None:
        books = expense_category(self.tenant, name="Books")
        self.order(1, "3.00", expense_category=books, status=PurchaseOrderStatus.ORDERED)
        short = PurchaseOrderStatus.CLOSED_SHORT
        self.order(5, "2.00", arrived=2, expense_category=books, status=short)
        self.order(1, "100.00", expense_category=books, status=PurchaseOrderStatus.DRAFT)
        self.order(1, "200.00", expense_category=books, status=PurchaseOrderStatus.APPROVED)
        # The only order of its category, which is then not listed at all.
        unused = expense_category(self.tenant, name="Unused")
        self.order(1, "400.00", expense_category=unused, status=PurchaseOrderStatus.CANCELED)

        body = self.report(PROCUREMENT_SPEND, **JUNE)

        self.assertEqual(
            [tuple(row[column] for column in self.columns_read) for row in body["data"]],
            [("Books", "13.00", "4.00", "0.00")],
        )
        self.assertEqual(
            body["meta"]["totals"],
            {"ordered_value": "13.00", "received_value": "4.00", "billed_value": "0.00"},
        )

    def test_the_period_holds_both_of_its_local_days(self) -> None:
        self.use_karachi_time()
        for price, moment in zip(("1.00", "2.00", "4.00", "8.00"), EDGES.values(), strict=True):
            self.bill(self.order(1, price, created_at=moment), price)

        self.assertEqual(
            self.columns(PROCUREMENT_SPEND, "ordered_value", "billed_value", **EDGE_DAY),
            [("6.00", "6.00")],
        )
