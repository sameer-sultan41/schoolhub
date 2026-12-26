"""A submitted order keeps the name and unit its stock items had at submission."""

from __future__ import annotations

from unittest import mock

from apps.inventory_assets.models import PurchaseOrder, StockItem
from apps.inventory_assets.models import PurchaseOrderStatus as Status
from apps.inventory_assets.purchase_orders.tests.base import (
    APPROVE,
    RECEIVE,
    UPDATE,
    VIEW,
    ReceivingTestCase,
)
from apps.inventory_assets.tests.base import PURCHASE_ORDERS_URL
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    configure_inventory,
    grant,
)
from core.tenancy.context import tenant_context


class ItemCopyTests(ReceivingTestCase):
    keys = (VIEW, UPDATE, RECEIVE)

    def change_item(self, name: str, unit: str) -> None:
        """Written directly: the API refuses a new unit while an order is open."""
        with tenant_context(self.tenant.id):
            StockItem.objects.filter(pk=self.paper.pk).update(name=name, unit=unit)

    def act(self, row: PurchaseOrder, action: str, **body) -> dict:
        response = self.change_order(row, action, **body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def shown(self, data: dict) -> tuple[str, str]:
        (line,) = data["lines"]
        return line["stock_item_name"], line["unit"]

    def test_an_approved_order_its_receipt_match_and_pdf_keep_the_old_name(self) -> None:
        configure_inventory(self.tenant, po_auto_approve_limit="1000")
        row = self.place(status=Status.DRAFT)
        submitted = self.act(row, "submit")
        self.assertEqual(submitted["status"], "approved")
        self.assertEqual(self.shown(submitted), ("Paper", "ream"))

        self.change_item("Card", "box")

        self.assertEqual(self.shown(self.retrieve(row).json()["data"]), ("Paper", "ream"))
        self.act(row, "order")
        self.assertEqual(self.shown(self.received(row, 1)), ("Paper", "ream"))
        match = self.client.get(f"{PURCHASE_ORDERS_URL}/{row.pk}/match").json()["data"]
        self.assertEqual([line["stock_item_name"] for line in match["lines"]], ["Paper"])
        with mock.patch("core.documents.render_pdf", return_value=b"%PDF-stub") as render:
            self.client.get(f"{PURCHASE_ORDERS_URL}/{row.pk}/pdf")
        page = render.call_args.args[0]
        for cell, printed in (("Paper", True), ("ream", True), ("Card", False), ("box", False)):
            with self.subTest(cell):
                self.assertIs(f"<td>{cell}</td>" in page, printed)

    def test_a_rejected_order_shows_todays_name_and_copies_it_when_resubmitted(self) -> None:
        approver = UserFactory(tenant=self.tenant)
        grant(approver, VIEW, APPROVE)
        row = self.place(status=Status.DRAFT)
        self.assertEqual(self.act(row, "submit")["status"], "pending_approval")
        self.change_item("Card", "box")
        self.assertEqual(self.shown(self.retrieve(row).json()["data"]), ("Paper", "ream"))

        authenticate(self.client, approver)
        rejected = self.act(row, "reject", decision_note="Too many")
        authenticate(self.client, self.user)

        self.assertEqual(self.shown(rejected), ("Card", "box"))
        self.assertEqual(self.shown(self.act(row, "submit")), ("Card", "box"))
        self.change_item("Foil", "roll")
        self.assertEqual(self.shown(self.retrieve(row).json()["data"]), ("Card", "box"))
