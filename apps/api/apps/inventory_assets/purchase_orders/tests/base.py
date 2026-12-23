"""Shared setup for the purchase order tests."""

from __future__ import annotations

from apps.inventory_assets.models import PurchaseOrder, PurchaseOrderItem
from apps.inventory_assets.tests.base import PURCHASE_ORDERS_URL, StockTestCase
from apps.inventory_assets.tests.factories import asset_category, stock_item, supplier
from core.tenancy.context import tenant_context

VIEW, CREATE, UPDATE, APPROVE = (
    f"inventory.purchase-order.{action}" for action in ("view", "create", "update", "approve")
)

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
