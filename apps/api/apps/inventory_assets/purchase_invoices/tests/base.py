"""Shared setup for the supplier invoice tests."""

from __future__ import annotations

from apps.fees_finance.models import Expense
from apps.inventory_assets.models import PurchaseInvoice, PurchaseOrder, PurchaseOrderStatus
from apps.inventory_assets.purchase_orders.tests.base import UPDATE, VIEW, PurchaseOrderTestCase
from apps.inventory_assets.tests.base import PURCHASE_INVOICES_URL
from apps.inventory_assets.tests.factories import purchase_order
from core.tenancy.context import tenant_context

FINANCE = "module.fees_finance"


class PurchaseInvoiceTestCase(PurchaseOrderTestCase):
    """``self.order`` is for 10 reams at 100.00, all received, so it is worth 1000.00."""

    keys = (VIEW, UPDATE)

    def setUp(self) -> None:
        super().setUp()
        self.today = self.tenant.local_date()
        self.order = self.received_order()

    def received_order(self, received_quantity=10, **fields) -> PurchaseOrder:
        line = {
            "stock_item": self.paper,
            "unit_price": "100",
            "received_quantity": received_quantity,
        }
        values = {
            "status": PurchaseOrderStatus.RECEIVED,
            "campus": self.campus,
            "supplier": self.supplier,
        }
        return purchase_order(self.tenant, lines=[line], **(values | fields))

    def bill(self, invoice_no: str = "INV-1", *, order: PurchaseOrder | None = None, **body):
        """`POST /purchase-invoices` for 100.00 of ``self.order``, unless told otherwise."""
        body = {
            "purchase_order_id": str((order or self.order).pk),
            "invoice_no": invoice_no,
            "invoice_date": str(self.today),
            "amount": "100.00",
        } | body
        return self.client.post(PURCHASE_INVOICES_URL, body, format="json")

    def billed(self, invoice_no: str = "INV-1", **options) -> PurchaseInvoice:
        """The stored invoice of a bill that must be accepted."""
        response = self.bill(invoice_no, **options)
        self.assertEqual(response.status_code, 201, response.content)
        with tenant_context(self.tenant.id):
            return PurchaseInvoice.objects.get(pk=response.json()["data"]["id"])

    def correct(self, invoice: PurchaseInvoice, **body):
        """`PATCH /purchase-invoices/{id}`."""
        url = f"{PURCHASE_INVOICES_URL}/{invoice.pk}"
        return self.client.patch(url, body, format="json")

    def corrected(self, invoice: PurchaseInvoice, **body) -> dict:
        response = self.correct(invoice, **body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def post_expense(self, invoice: PurchaseInvoice):
        """`POST /purchase-invoices/{id}:post-expense`."""
        return self.client.post(f"{PURCHASE_INVOICES_URL}/{invoice.pk}:post-expense")

    def posted(self, invoice: PurchaseInvoice) -> dict:
        response = self.post_expense(invoice)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def open_file(self, invoice: PurchaseInvoice):
        return self.client.get(f"{PURCHASE_INVOICES_URL}/{invoice.pk}/file")

    def stored_invoices(self) -> list[PurchaseInvoice]:
        with tenant_context(self.tenant.id):
            return list(PurchaseInvoice.objects.order_by("created_at"))

    def expenses(self) -> list[Expense]:
        with tenant_context(self.tenant.id):
            return list(Expense.objects.order_by("created_at"))
