"""The three-way match of an order, and the printed order."""

from __future__ import annotations

from decimal import Decimal
from unittest import mock

from django.utils import timezone

from apps.inventory_assets.models import APPROVED_STATUSES, PurchaseOrder
from apps.inventory_assets.models import PurchaseOrderStatus as Status
from apps.inventory_assets.purchase_orders.tests.base import UPDATE, VIEW, PurchaseOrderTestCase
from apps.inventory_assets.purchase_orders.viewset import NOT_PRINTABLE
from apps.inventory_assets.tests.base import PURCHASE_ORDERS_URL
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    campus,
    grant,
    purchase_invoice,
    purchase_order,
    supplier,
)

RENDER = "core.documents.render_pdf"


class OrderMatchTests(PurchaseOrderTestCase):
    def match(self, row: PurchaseOrder) -> dict:
        response = self.client.get(f"{PURCHASE_ORDERS_URL}/{row.pk}/match")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def totals(self, row: PurchaseOrder) -> dict[str, Decimal]:
        return {name: Decimal(value) for name, value in self.match(row).items() if name != "lines"}

    def partly_received(self) -> PurchaseOrder:
        """4 of 10 reams at 2.50 and 1 of 3 laptops at 1000 came."""
        lines = [
            {"stock_item": self.paper, "received_quantity": 4},
            {
                "asset_category": self.laptops,
                "description": "Laptop 14 inch",
                "quantity": 3,
                "unit_price": "1000",
                "received_quantity": 1,
            },
        ]
        return purchase_order(
            self.tenant, lines=lines, status=Status.PARTIALLY_RECEIVED, tax_amount=100
        )

    def test_the_match_shows_each_line_as_ordered_and_received(self) -> None:
        row = self.partly_received()

        shown = [
            (
                line["line_no"],
                line["stock_item_name"],
                line["description"],
                Decimal(line["ordered_quantity"]),
                Decimal(line["received_quantity"]),
                Decimal(line["remaining_quantity"]),
                Decimal(line["received_value"]),
            )
            for line in self.match(row)["lines"]
        ]

        self.assertEqual(
            shown, [(1, "Paper", "", 10, 4, 6, 10), (2, None, "Laptop 14 inch", 3, 1, 2, 1000)]
        )

    def test_the_match_totals_every_invoice_of_the_order(self) -> None:
        row = self.partly_received()
        for fields in (
            {"amount": 500, "tax_amount": 50},
            {"amount": 100},
            {"amount": 7, "deleted_at": timezone.now()},
        ):
            purchase_invoice(self.tenant, purchase_order=row, **fields)
        purchase_invoice(self.tenant)

        self.assertEqual(
            self.totals(row),
            {
                "ordered": 3025,
                "received": 1010,
                "billed": 600,
                "billed_tax": 50,
                "received_not_billed": 410,
            },
        )

    def test_nothing_is_left_to_bill_once_more_was_billed_than_received(self) -> None:
        row = self.partly_received()
        purchase_invoice(self.tenant, purchase_order=row, amount=1011)

        totals = self.totals(row)

        self.assertEqual((totals["billed"], totals["received_not_billed"]), (1011, 0))


class OrderPdfTests(PurchaseOrderTestCase):
    def print_order(self, row: PurchaseOrder):
        """The response, and the HTML the PDF was rendered from."""
        with mock.patch(RENDER, return_value=b"%PDF-stub") as render:
            response = self.client.get(f"{PURCHASE_ORDERS_URL}/{row.pk}/pdf")
        return response, render.call_args.args[0] if render.called else None

    def printed(self, row: PurchaseOrder) -> str:
        response, page = self.print_order(row)
        self.assertEqual(response.status_code, 200, response.content)
        return page

    def test_the_pdf_shows_the_order_to_the_supplier(self) -> None:
        row = purchase_order(
            self.tenant,
            lines=[{"stock_item": self.paper}],
            status=Status.ORDERED,
            supplier=self.supplier,
            tax_amount=5,
            po_no='PO/7 "A"',
            notes="Ask for a discount",
        )

        response, page = self.print_order(row)

        self.assertEqual(response.content, b"%PDF-stub")
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertEqual(
            response["Content-Disposition"], 'inline; filename="purchase-order-PO-7-A-.pdf"'
        )
        currency = self.tenant.currency
        for shown in ("Paper House", "<td>Paper</td>", "ream", currency, "25.00", "30.00"):
            with self.subTest(shown):
                self.assertIn(shown, page)
        # Notes are the school's own.
        self.assertNotIn("Ask for a discount", page)

    def test_pdf_escapes_supplier_and_line_text(self) -> None:
        markup = "<script>x</script>"
        place = campus(self.tenant, name=f"Campus {markup}")
        seller = supplier(
            self.tenant,
            name=f"Supplier {markup}",
            contact_person=f"Contact {markup}",
            address=f"Address {markup}",
        )
        line = {"asset_category": self.laptops, "description": f"Line {markup}", "quantity": 1}
        row = purchase_order(
            self.tenant, lines=[line], status=Status.ORDERED, campus=place, supplier=seller
        )

        page = self.printed(row)

        for source in ("Campus", "Supplier", "Contact", "Address", "Line"):
            with self.subTest(source):
                self.assertIn(f"{source} &lt;script&gt;x&lt;/script&gt;", page)
        self.assertNotIn("<script>", page)

    def test_only_an_approved_order_prints(self) -> None:
        for status in (Status.DRAFT, Status.PENDING_APPROVAL, Status.CANCELED):
            with self.subTest(status):
                response, page = self.print_order(purchase_order(self.tenant, status=status))
                self.assert_says(response, status=NOT_PRINTABLE)
                self.assertIsNone(page)
        for status in APPROVED_STATUSES:
            with self.subTest(status):
                self.printed(purchase_order(self.tenant, status=status))

    def test_the_match_and_the_pdf_need_the_view_key(self) -> None:
        row = purchase_order(self.tenant, status=Status.ORDERED)
        user = UserFactory(tenant=self.tenant)
        grant(user, UPDATE)
        authenticate(self.client, user)
        match_url = f"{PURCHASE_ORDERS_URL}/{row.pk}/match"

        self.assertEqual(self.client.get(match_url).status_code, 403)
        self.assertEqual(self.print_order(row)[0].status_code, 403)

        self.allow(VIEW, user=user)
        self.assertEqual(self.client.get(match_url).status_code, 200)
        self.assertEqual(self.print_order(row)[0].status_code, 200)
