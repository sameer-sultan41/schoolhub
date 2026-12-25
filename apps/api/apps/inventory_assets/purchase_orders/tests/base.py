"""Shared setup for the purchase order tests."""

from __future__ import annotations

import datetime
from decimal import Decimal

from apps.inventory_assets.models import (
    Asset,
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseReceipt,
    PurchaseReceiptItem,
    StockItem,
)
from apps.inventory_assets.models import PurchaseOrderStatus as Status
from apps.inventory_assets.tests.base import PURCHASE_ORDERS_URL, STOCK_ITEMS_URL, StockTestCase
from apps.inventory_assets.tests.factories import (
    asset_category,
    order_state,
    purchase_order,
    stock_item,
    supplier,
)
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context

VIEW, CREATE, UPDATE, APPROVE = (
    f"inventory.purchase-order.{action}" for action in ("view", "create", "update", "approve")
)
RECEIVE = "inventory.purchase-order.receive"
VIEW_STOCK = "inventory.stock-item.view"

LARGEST = "9999999999.99"
UNKNOWN_SUPPLIER = "Choose an active supplier."
UNKNOWN_CAMPUS = "Choose a campus you can use."
UNKNOWN_EXPENSE_CATEGORY = "Unknown expense category."
UNKNOWN_ITEM = "Choose an existing stock item."
UNKNOWN_CATEGORY = "Choose an existing category."
LISTED_TWICE = "List each item once."
ASSET_QUANTITY = "Order a whole number of assets from 1 to 200."
LINE_TOO_LARGE = f"A line total cannot be above {LARGEST}."
TOTAL_TOO_LARGE = f"An order total cannot be above {LARGEST}."
NOT_DRAFT = "Only a draft can be changed."
ITEMS_NOT_ON_CAMPUS = (
    "The order has stock items that are not active on this campus. Replace those lines too."
)


class PurchaseOrderTestCase(StockTestCase):
    """The store buys ``self.paper`` and laptops from ``self.supplier``."""

    keys: tuple[str, ...] = (VIEW, CREATE, UPDATE)

    def setUp(self) -> None:
        super().setUp()
        self.allow(*self.keys)
        self.supplier = supplier(self.tenant, name="Paper House")
        self.paper = stock_item(self.tenant, name="Paper", unit="ream", campus=self.campus)
        self.laptops = asset_category(self.tenant, name="Laptops")
        self.header = {"supplier_id": str(self.supplier.pk), "campus_id": str(self.campus.pk)}

    def stock_line(self, item=None, quantity="10", unit_price="2.50", **fields) -> dict:
        return {
            "item_type": "stock_item",
            "stock_item_id": str((item or self.paper).pk),
            "quantity": quantity,
            "unit_price": unit_price,
        } | fields

    def asset_line(self, quantity="2", unit_price="1000", **fields) -> dict:
        return {
            "item_type": "asset",
            "asset_category_id": str(self.laptops.pk),
            "description": "Laptop 14 inch",
            "quantity": quantity,
            "unit_price": unit_price,
        } | fields

    def draft(self, *lines: dict, **fields):
        return self.draft_order(*lines, **(self.header | fields))

    def drafted(self, *lines: dict, **fields) -> dict:
        response = self.draft(*lines, **fields)
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["data"]

    def edited(self, row: PurchaseOrder, **body) -> dict:
        response = self.edit_order(row, **body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def stored_order(self, row: PurchaseOrder) -> PurchaseOrder:
        with tenant_context(self.tenant.id):
            return PurchaseOrder.objects.get(pk=row.pk)

    def lines_of(self, row: PurchaseOrder) -> list[PurchaseOrderItem]:
        with tenant_context(self.tenant.id):
            return list(PurchaseOrderItem.objects.filter(purchase_order=row).order_by("line_no"))

    def row_counts(self) -> tuple[int, int]:
        with tenant_context(self.tenant.id):
            return PurchaseOrder.objects.count(), PurchaseOrderItem.objects.count()

    def retrieve(self, row: PurchaseOrder):
        return self.client.get(f"{PURCHASE_ORDERS_URL}/{row.pk}")

    def ids(self, **params) -> list[str]:
        response = self.client.get(PURCHASE_ORDERS_URL, params)
        self.assertEqual(response.status_code, 200, response.content)
        return [row["id"] for row in response.json()["data"]]


class ReceivingTestCase(PurchaseOrderTestCase):
    """Orders placed ten days ago on ``self.campus``."""

    keys = (VIEW, UPDATE, RECEIVE, VIEW_STOCK)

    def setUp(self) -> None:
        super().setUp()
        self.today = self.tenant.local_date()
        self.placed_on = self.today - datetime.timedelta(days=10)

    def place(self, *lines: dict, **fields) -> PurchaseOrder:
        """A placed order of ``lines``, or of 10 reams of paper at 2.50."""
        values = {"status": Status.ORDERED, "campus": self.campus, "supplier": self.supplier}
        values |= fields
        if order_state(values["status"])["order_date"] is not None:
            values["order_date"] = self.placed_on
        rows = list(lines) or [{"stock_item": self.paper}]
        return purchase_order(self.tenant, lines=rows, **values)

    def laptops_line(self, **fields) -> dict:
        line = {
            "asset_category": self.laptops,
            "description": "Laptop 14 inch",
            "quantity": 3,
            "unit_price": "1000",
        }
        return line | fields

    def receive(self, row: PurchaseOrder, *quantities, key=None, **body):
        """Receive ``quantities`` of the order's lines, in line order; None skips a line."""
        lines = [
            {"id": str(line.pk), "quantity": str(quantity)}
            for line, quantity in zip(self.lines_of(row), quantities, strict=False)
            if quantity is not None
        ]
        body = {
            "updated_at": self.order_version(row),
            "received_on": str(self.today),
            "lines": lines,
        } | body
        return self.send(f"{PURCHASE_ORDERS_URL}/{row.pk}:receive", body, key=key)

    def received(self, row: PurchaseOrder, *quantities, **options) -> dict:
        response = self.receive(row, *quantities, **options)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def close(self, row: PurchaseOrder, reason: str = "Discontinued"):
        return self.change_order(row, "close", closed_short_reason=reason)

    def received_so_far(self, row: PurchaseOrder) -> list[Decimal]:
        return [line.received_quantity for line in self.lines_of(row)]

    def assets_of(self, row: PurchaseOrder) -> list[Asset]:
        with tenant_context(self.tenant.id):
            return list(Asset.objects.filter(purchase_order=row))

    def receipt_counts(self) -> tuple[int, int]:
        with tenant_context(self.tenant.id):
            return PurchaseReceipt.objects.count(), PurchaseReceiptItem.objects.count()

    def assert_untouched(self, row: PurchaseOrder, status: str = Status.ORDERED) -> None:
        """Nothing was received of ``row``, nor anything written for it."""
        self.assertEqual(self.stored_order(row).status, status)
        self.assertEqual(set(self.received_so_far(row)), {Decimal(0)})
        self.assertEqual(self.receipt_counts(), (0, 0))
        self.assertEqual(self.assets_of(row), [])
        self.assertEqual(self.movements_of(self.paper), [])
        with tenant_context(self.tenant.id):
            self.assertFalse(AuditLog.objects.filter(action="receive").exists())

    def list_of(self, url: str, **params) -> list[dict]:
        response = self.client.get(url, params)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def receipts_url(self, row: PurchaseOrder) -> str:
        return f"{PURCHASE_ORDERS_URL}/{row.pk}/receipts"

    def history_url(self, item: StockItem) -> str:
        return f"{STOCK_ITEMS_URL}/{item.pk}/purchase-history"
