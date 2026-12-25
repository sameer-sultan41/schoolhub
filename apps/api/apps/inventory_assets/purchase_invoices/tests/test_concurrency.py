"""Invoices of one order written on two connections at once (L30)."""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal

from apps.inventory_assets.models import PurchaseInvoice, PurchaseOrderStatus
from apps.inventory_assets.purchase_invoices.services import NOTE_NEEDED, create_invoice
from apps.inventory_assets.tests.base import PURCHASE_INVOICES_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import purchase_invoice, purchase_order, stock_item
from core.tenancy.context import tenant_atomic


class PurchaseInvoiceRaceTests(InventoryConcurrencyTestCase):
    """The goods received are worth 25.00, and finance is off."""

    keys = ("inventory.purchase-order.view", "inventory.purchase-order.update")

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            line = {"stock_item": stock_item(self.tenant), "received_quantity": 10}
            self.order = purchase_order(
                self.tenant, lines=[line], status=PurchaseOrderStatus.RECEIVED
            )

    def body(self, invoice_no: str, amount: str) -> dict:
        return {
            "purchase_order_id": self.order.pk,
            "invoice_no": invoice_no,
            "invoice_date": self.tenant.local_date(),
            "amount": amount,
        }

    def billing_first(self, amount: str) -> Callable[[], None]:
        def bill() -> None:
            fields = self.body("INV-1", amount) | {"amount": Decimal(amount)}
            create_invoice(fields, tenant_id=self.tenant.pk, user=self.user)

        return bill

    def test_two_invoices_that_together_pass_the_received_value_need_a_note(self) -> None:
        response = self.post_during(
            self.billing_first("15.00"), PURCHASE_INVOICES_URL, self.body("INV-2", "15.00")
        )

        self.assert_says(response, "variance_note", NOTE_NEEDED)
        with tenant_atomic(self.tenant.id):
            saved = list(PurchaseInvoice.objects.values_list("invoice_no", flat=True))
        self.assertEqual(saved, ["INV-1"])

    def test_a_correction_counts_the_invoice_it_waited_for(self) -> None:
        with tenant_atomic(self.tenant.id):
            mine = purchase_invoice(self.tenant, purchase_order=self.order)

        response = self.patch_during(
            self.billing_first("15.00"),
            f"{PURCHASE_INVOICES_URL}/{mine.pk}",
            {"amount": "15.00"},
        )

        self.assert_says(response, "variance_note", NOTE_NEEDED)
        with tenant_atomic(self.tenant.id):
            mine.refresh_from_db()
        self.assertEqual(mine.amount, Decimal("10.00"))
