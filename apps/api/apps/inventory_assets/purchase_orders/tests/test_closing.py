"""Closing a partly received order short."""

from __future__ import annotations

from apps.inventory_assets.models import PurchaseOrderStatus as Status
from apps.inventory_assets.purchase_orders.services import receiving
from apps.inventory_assets.purchase_orders.tests.base import ReceivingTestCase


class CloseTests(ReceivingTestCase):
    def test_close_needs_a_reason_and_at_least_one_receipt(self) -> None:
        row = self.place()
        self.assert_says(self.close(row), status=receiving.NOT_CLOSABLE)
        self.assertEqual(self.stored_order(row).status, Status.ORDERED)

        self.received(row, 8)
        self.assertEqual(self.close(row, reason=" ").status_code, 400)
        self.assertEqual(self.change_order(row, "close").status_code, 400)
        self.assertEqual(self.stored_order(row).status, Status.PARTIALLY_RECEIVED)

        response = self.close(row, reason="Discontinued")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["status"], "closed_short")
        stored = self.stored_order(row)
        self.assertEqual(
            (stored.status, stored.closed_short_reason), (Status.CLOSED_SHORT, "Discontinued")
        )
        entry = self.audit_entry("close", row)
        self.assertEqual(entry.before, {"status": "partially_received", "closed_short_reason": ""})
        self.assertEqual(
            entry.after, {"status": "closed_short", "closed_short_reason": "Discontinued"}
        )

    def test_only_a_partially_received_order_can_be_closed(self) -> None:
        for status in set(Status) - {Status.PARTIALLY_RECEIVED}:
            with self.subTest(status):
                row = self.place(status=status)
                self.assert_says(self.close(row), status=receiving.NOT_CLOSABLE)
                self.assertEqual(self.stored_order(row).status, status)
