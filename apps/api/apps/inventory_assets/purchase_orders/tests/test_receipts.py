"""Reading receipts: an order's list, an item's purchase history, and their tables."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.db import IntegrityError, ProgrammingError, connection, transaction
from django.test.utils import CaptureQueriesContext

from apps.inventory_assets.models import PurchaseReceipt, PurchaseReceiptItem
from apps.inventory_assets.purchase_orders.tests.base import VIEW_STOCK, ReceivingTestCase
from apps.inventory_assets.tests.base import PURCHASE_ORDERS_URL, STOCK_ITEMS_URL
from apps.inventory_assets.tests.factories import (
    UserFactory,
    authenticate,
    grant,
    stock_item,
    supplier,
)
from core.tenancy.context import tenant_context


class ReceiptListTests(ReceivingTestCase):
    def test_receipts_are_listed_newest_first(self) -> None:
        row = self.place()
        yesterday = str(self.today - datetime.timedelta(days=1))
        today = self.received(row, 1)
        early = self.received(row, 2, received_on=yesterday)
        late = self.received(row, 3, received_on=yesterday)
        self.received(self.place(), 4)

        self.assertEqual(self.list_of(self.receipts_url(row)), [today, late, early])

    def test_an_order_without_receipts_lists_none(self) -> None:
        self.received(self.place(), 1)
        self.assertEqual(self.list_of(self.receipts_url(self.place())), [])
        unknown = f"{PURCHASE_ORDERS_URL}/{self.user.pk}/receipts"
        self.assertEqual(self.client.get(unknown).status_code, 404)

    def test_the_query_count_does_not_grow_with_the_receipts(self) -> None:
        row = self.place({"stock_item": self.paper}, self.laptops_line())
        self.received(row, 1)
        self.list_of(self.receipts_url(row))
        with CaptureQueriesContext(connection) as one:
            self.assertEqual(len(self.list_of(self.receipts_url(row))), 1)

        self.received(row, 1, 1)
        self.received(row, 1, 1)
        with CaptureQueriesContext(connection) as three:
            self.assertEqual(len(self.list_of(self.receipts_url(row))), 3)
        self.assertEqual(len(three), len(one))


class PurchaseHistoryTests(ReceivingTestCase):
    def test_purchase_history_lists_received_lines_newest_first(self) -> None:
        pens = stock_item(self.tenant, campus=self.campus)
        dearer = supplier(self.tenant, name="Stationers")
        old = self.place({"stock_item": self.paper}, {"stock_item": pens}, self.laptops_line())
        new = self.place({"stock_item": self.paper, "unit_price": "3.00"}, supplier=dearer)
        yesterday = str(self.today - datetime.timedelta(days=1))
        self.received(new, 5)
        self.received(old, 2, 7, 1, received_on=yesterday)
        # Ordered but not received.
        self.place()

        caller = UserFactory(tenant=self.tenant)
        grant(caller, VIEW_STOCK)
        authenticate(self.client, caller)
        rows = self.list_of(self.history_url(self.paper))

        shown = [
            (
                row["received_on"],
                row["supplier_id"],
                row["supplier_name"],
                Decimal(row["quantity"]),
                Decimal(row["unit_price"]),
                row["purchase_order_id"],
                row["po_no"],
            )
            for row in rows
        ]
        self.assertEqual(
            shown,
            [
                (str(self.today), str(dearer.pk), "Stationers", 5, 3, str(new.pk), new.po_no),
                (
                    yesterday,
                    str(self.supplier.pk),
                    "Paper House",
                    2,
                    Decimal("2.50"),
                    str(old.pk),
                    old.po_no,
                ),
            ],
        )

    def test_an_item_never_bought_has_an_empty_history(self) -> None:
        self.received(self.place(), 1)
        unused = stock_item(self.tenant, campus=self.campus)
        self.assertEqual(self.list_of(self.history_url(unused)), [])
        unknown = f"{STOCK_ITEMS_URL}/{self.user.pk}/purchase-history"
        self.assertEqual(self.client.get(unknown).status_code, 404)

    def test_the_query_count_does_not_grow_with_the_purchases(self) -> None:
        self.received(self.place(), 1)
        self.list_of(self.history_url(self.paper))
        with CaptureQueriesContext(connection) as one:
            self.assertEqual(len(self.list_of(self.history_url(self.paper))), 1)

        for name in ("Second", "Third"):
            self.received(self.place(supplier=supplier(self.tenant, name=name)), 1)
        with CaptureQueriesContext(connection) as three:
            self.assertEqual(len(self.list_of(self.history_url(self.paper))), 3)
        self.assertEqual(len(three), len(one))


class ReceiptTableTests(ReceivingTestCase):
    """What the database itself refuses."""

    def setUp(self) -> None:
        super().setUp()
        self.row = self.place({"stock_item": self.paper}, self.laptops_line())
        self.received(self.row, 3, key="k")
        with tenant_context(self.tenant.id):
            self.receipt = PurchaseReceipt.objects.get()
            self.line = PurchaseReceiptItem.objects.get()

    def test_receipts_cannot_be_updated_or_deleted(self) -> None:
        for stored in (self.receipt, self.line):
            rows = type(stored).objects.filter(pk=stored.pk)
            attempts = {
                "save": stored.save,
                "delete": stored.delete,
                "update": lambda rows=rows: rows.update(created_by=None),
                "bulk delete": lambda rows=rows: rows.delete(),
            }
            for name, attempt in attempts.items():
                with (
                    self.subTest(name, table=stored._meta.db_table),
                    tenant_context(self.tenant.id),
                    self.assertRaises(RuntimeError),
                ):
                    attempt()

        for statement in (
            "UPDATE purchase_receipts SET delivery_note_no = 'Rewritten'",
            "DELETE FROM purchase_receipts",
            "UPDATE purchase_receipt_items SET quantity = 1",
            "DELETE FROM purchase_receipt_items",
        ):
            with (
                self.subTest(statement),
                tenant_context(self.tenant.id),
                self.assertRaisesRegex(ProgrammingError, "permission denied"),
                transaction.atomic(),
                connection.cursor() as cursor,
            ):
                cursor.execute(statement)
        self.assertEqual(self.receipt_counts(), (1, 1))

    def test_a_quantity_is_above_zero_and_a_line_listed_once(self) -> None:
        paper_line, laptops_line = self.lines_of(self.row)
        cases = (
            ("purchase_receipt_items_quantity", laptops_line, 0),
            ("purchase_receipt_items_quantity", laptops_line, -1),
            ("purchase_receipt_items_line_once", paper_line, 1),
        )
        for constraint, line, quantity in cases:
            with (
                self.subTest(constraint, quantity=quantity),
                tenant_context(self.tenant.id),
                self.assertRaisesRegex(IntegrityError, constraint),
                transaction.atomic(),
            ):
                self.add_line(line, quantity)
        with tenant_context(self.tenant.id):
            self.add_line(laptops_line, 1)
        self.assertEqual(self.receipt_counts(), (1, 2))

    def add_line(self, line, quantity) -> None:
        PurchaseReceiptItem.objects.create(
            tenant=self.tenant,
            purchase_receipt=self.receipt,
            purchase_order_item=line,
            quantity=quantity,
        )

    def test_a_key_is_used_once_per_school(self) -> None:
        fields = {
            "tenant": self.tenant,
            "purchase_order": self.row,
            "received_on": self.today,
            "received_by": self.user.pk,
        }
        with (
            tenant_context(self.tenant.id),
            self.assertRaisesRegex(IntegrityError, "purchase_receipts_key_unique"),
            transaction.atomic(),
        ):
            PurchaseReceipt.objects.create(idempotency_key="k", **fields)
        with tenant_context(self.tenant.id):
            PurchaseReceipt.objects.create(idempotency_key="another", **fields)
        self.assertEqual(self.receipt_counts(), (2, 1))
