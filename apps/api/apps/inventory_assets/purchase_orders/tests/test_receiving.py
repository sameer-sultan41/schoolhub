"""Receiving a placed order: receipts, and the stock and assets they bring."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.models import (
    AssetCategory,
    StockItem,
    StockItemStatus,
    Supplier,
    SupplierStatus,
)
from apps.inventory_assets.models import PurchaseOrderStatus as Status
from apps.inventory_assets.purchase_orders.services import receiving
from apps.inventory_assets.purchase_orders.services.approval import NOT_CANCELABLE
from apps.inventory_assets.purchase_orders.tests.base import (
    RECEIVE,
    UPDATE,
    VIEW,
    VIEW_STOCK,
    ReceivingTestCase,
)
from apps.inventory_assets.stock_movements.services import INACTIVE_ITEM, UNKNOWN_ITEM
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset_category,
    authenticate,
    campus,
    grant,
    grant_default_role,
    stock_item,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

IN_THE_FUTURE = "This date is in the future."


class ReceiveTests(ReceivingTestCase):
    def test_partial_receipt_8_of_10_then_2_completes_the_order(self) -> None:
        row = self.place()

        self.received(row, 8)
        self.assertEqual(self.stored_order(row).status, Status.PARTIALLY_RECEIVED)
        self.assertEqual(self.received_so_far(row), [8])

        self.received(row, 2)
        self.assertEqual(self.stored_order(row).status, Status.RECEIVED)
        self.assertEqual(self.received_so_far(row), [10])
        self.assertEqual(self.holding(self.paper), (10, Decimal("2.50")))
        self.assertEqual(self.receipt_counts(), (2, 2))

    def test_an_order_is_complete_only_when_every_line_is(self) -> None:
        row = self.place({"stock_item": self.paper}, self.laptops_line())

        self.received(row, 10)
        self.assertEqual(self.stored_order(row).status, Status.PARTIALLY_RECEIVED)

        self.received(row, None, 3)
        self.assertEqual(self.stored_order(row).status, Status.RECEIVED)

    def test_the_answer_is_the_receipt_with_its_lines(self) -> None:
        row = self.place({"stock_item": self.paper}, self.laptops_line())
        paper_line, laptops_line = self.lines_of(row)

        data = self.received(row, "2.5", 1, delivery_note_no="DN-7")

        self.assertEqual(
            (data["purchase_order_id"], data["received_on"], data["delivery_note_no"]),
            (str(row.pk), str(self.today), "DN-7"),
        )
        self.assertEqual(data["received_by"], str(self.user.pk))
        shown = [
            (
                line["purchase_order_item_id"],
                line["line_no"],
                line["item_type"],
                line["stock_item_name"],
                line["unit"],
                line["description"],
                Decimal(line["quantity"]),
            )
            for line in data["lines"]
        ]
        self.assertEqual(
            shown,
            [
                (str(paper_line.pk), 1, "stock_item", "Paper", "ream", "", Decimal("2.5")),
                (str(laptops_line.pk), 2, "asset", None, None, "Laptop 14 inch", Decimal(1)),
            ],
        )

    def test_stock_line_posts_purchase_in_at_the_line_price(self) -> None:
        row = self.place({"stock_item": self.paper, "unit_price": "2.50"}, tax_amount="5")
        (line,) = self.lines_of(row)

        receipt = self.received(row, 4)

        (movement,) = self.movements_of(self.paper)
        self.assertEqual(
            (movement.movement_type, movement.quantity_delta, movement.unit_cost),
            ("purchase_in", 4, Decimal("2.50")),
        )
        self.assertEqual(
            (movement.purchase_order_item_id, movement.reference, movement.created_by),
            (line.pk, receipt["id"], self.user.pk),
        )
        self.assertEqual(self.holding(self.paper), (4, Decimal("2.50")))

    def test_asset_line_creates_that_many_in_store_assets_with_tags(self) -> None:
        row = self.place(self.laptops_line())
        day = self.today - datetime.timedelta(days=2)

        self.received(row, 2, received_on=str(day))

        assets = self.assets_of(row)
        self.assertEqual(len(assets), 2)
        self.assertEqual(len({asset.asset_tag for asset in assets} - {""}), 2)
        for asset in assets:
            with self.subTest(asset.asset_tag):
                self.assertEqual(
                    (asset.name, asset.status, asset.condition, asset.serial_no),
                    ("Laptop 14 inch", "in_store", "new", ""),
                )
                self.assertEqual((asset.purchase_date, asset.purchase_cost), (day, 1000))
                self.assertEqual(
                    (asset.asset_category_id, asset.campus_id, asset.supplier_id),
                    (self.laptops.pk, self.campus.pk, self.supplier.pk),
                )
                self.assertEqual(self.audit_entry("create", asset).after["status"], "in_store")

    def test_each_asset_line_gives_its_assets_its_own_category_and_price(self) -> None:
        projectors = asset_category(self.tenant, name="Projectors")
        row = self.place(
            self.laptops_line(),
            self.laptops_line(asset_category=projectors, unit_price="450"),
        )

        self.received(row, 2, 1)

        self.assertCountEqual(
            [(asset.asset_category_id, asset.purchase_cost) for asset in self.assets_of(row)],
            [(self.laptops.pk, 1000), (self.laptops.pk, 1000), (projectors.pk, 450)],
        )

    def test_a_long_description_is_cut_to_the_length_of_an_asset_name(self) -> None:
        row = self.place(self.laptops_line(description="x" * 149 + " " + "y" * 50, quantity=1))

        self.received(row, 1)

        (asset,) = self.assets_of(row)
        self.assertEqual(asset.name, "x" * 149)

    def test_receiving_is_audited_with_what_it_changed(self) -> None:
        row = self.place()
        (line,) = self.lines_of(row)

        receipt = self.received(row, 8)

        entry = self.audit_entry("receive", row)
        self.assertEqual(
            entry.before,
            {"status": "ordered", "lines": [{"id": str(line.pk), "received_quantity": "0.00"}]},
        )
        self.assertEqual(
            entry.after,
            {
                "status": "partially_received",
                "lines": [{"id": str(line.pk), "received_quantity": "8.00"}],
                "receipt_id": receipt["id"],
            },
        )

    def test_a_deactivated_supplier_or_deleted_category_does_not_stop_a_delivery(self) -> None:
        row = self.place({"stock_item": self.paper}, self.laptops_line(quantity=1))
        with tenant_context(self.tenant.id):
            Supplier.objects.filter(pk=self.supplier.pk).update(status=SupplierStatus.INACTIVE)
            AssetCategory.objects.filter(pk=self.laptops.pk).update(deleted_at=timezone.now())

        self.received(row, 10, 1)

        self.assertEqual(self.stored_order(row).status, Status.RECEIVED)
        self.assertEqual(len(self.assets_of(row)), 1)

    def test_fifty_assets_take_as_many_queries_as_one(self) -> None:
        row = self.place(self.laptops_line(quantity=100))
        # The first request also fills the permission caches.
        self.received(row, 1)

        queries = []
        for quantity in (1, 50):
            with CaptureQueriesContext(connection) as captured:
                self.received(row, quantity)
            queries.append(len(captured))

        self.assertEqual(queries[0], queries[1])
        assets = {asset.pk for asset in self.assets_of(row)}
        self.assertEqual(len(assets), 52)
        with tenant_context(self.tenant.id):
            entries = AuditLog.objects.filter(action="create", resource_id__in=assets)
            self.assertEqual(entries.count(), 52)


class ReceiveRefusalTests(ReceivingTestCase):
    def test_one_receipt_registers_at_most_500_assets(self) -> None:
        lines = [self.laptops_line(quantity=200) for _ in range(3)]
        row = self.place({"stock_item": self.paper}, *lines)

        refused = self.receive(row, 10, 200, 200, 101)
        self.assert_says(refused, lines=receiving.TOO_MANY_ASSETS)
        self.assert_untouched(row)

        # The 10 reams do not count.
        self.received(row, 10, 200, 200, 100)
        self.assertEqual(len(self.assets_of(row)), 500)

    def test_receiving_more_than_ordered_is_refused_and_writes_nothing(self) -> None:
        row = self.place({"stock_item": self.paper}, self.laptops_line())

        response = self.receive(row, 10, 4)

        self.assert_says(response, lines__1__quantity="Only 3.00 left to receive.")
        self.assert_untouched(row)

        self.received(row, 8)
        response = self.receive(row, "2.01")
        self.assert_says(response, lines__0__quantity="Only 2.00 left to receive.")
        self.assertEqual(self.received_so_far(row), [8, 0])
        self.assertEqual(self.receipt_counts(), (1, 1))

    def test_receive_refused_before_ordered(self) -> None:
        for status in (Status.DRAFT, Status.PENDING_APPROVAL, Status.APPROVED):
            with self.subTest(status):
                row = self.place(status=status)
                self.assert_says(self.receive(row, 1), status=receiving.NOT_RECEIVABLE)
                self.assert_untouched(row, status)

        self.received(self.place(), 1)

    def test_an_order_that_is_over_takes_no_new_receipt(self) -> None:
        for status in (Status.RECEIVED, Status.CLOSED_SHORT, Status.CANCELED):
            with self.subTest(status):
                row = self.place(status=status)
                self.assert_says(self.receive(row, 1), status=receiving.NOT_RECEIVABLE)
                self.assert_untouched(row, status)

    def test_lines_are_checked_against_the_order(self) -> None:
        row = self.place({"stock_item": self.paper}, self.laptops_line())
        paper, laptops = (str(line.pk) for line in self.lines_of(row))
        (foreign,) = (str(line.pk) for line in self.lines_of(self.place()))
        unknown = str(self.user.pk)
        cases = (
            ([(paper, "1"), (foreign, "1")], {"lines__1__id": receiving.UNKNOWN_LINE}),
            ([(unknown, "1")], {"lines__0__id": receiving.UNKNOWN_LINE}),
            ([(paper, "1"), (paper, "1")], {"lines__1__id": receiving.LINE_LISTED_TWICE}),
            ([(laptops, "1.5")], {"lines__0__quantity": receiving.ASSETS_NOT_WHOLE}),
            (
                [(foreign, "1"), (paper, "11")],
                {
                    "lines__0__id": receiving.UNKNOWN_LINE,
                    "lines__1__quantity": "Only 10.00 left to receive.",
                },
            ),
        )
        for lines, issues in cases:
            with self.subTest(issues):
                body = [{"id": line_id, "quantity": quantity} for line_id, quantity in lines]
                self.assert_says(self.receive(row, lines=body), **issues)
                self.assert_untouched(row)

    def test_malformed_input_is_refused(self) -> None:
        row = self.place()
        (line,) = self.lines_of(row)
        cases = (
            {"lines": []},
            {"lines": None},
            {"lines": [{"id": str(line.pk), "quantity": "0"}]},
            {"lines": [{"id": str(line.pk), "quantity": "-1"}]},
            {"lines": [{"id": str(line.pk), "quantity": "1.001"}]},
            {"lines": [{"id": str(line.pk)}]},
            {"received_on": None},
            {"delivery_note_no": "x" * 51},
        )
        for change in cases:
            with self.subTest(change):
                self.assertEqual(self.receive(row, 1, **change).status_code, 400)
        self.assert_untouched(row)

        self.received(row, 1, delivery_note_no="x" * 50)

    def test_a_key_is_required_and_at_most_64_characters(self) -> None:
        row = self.place()
        (line,) = self.lines_of(row)
        body = {
            "received_on": str(self.today),
            "lines": [{"id": str(line.pk), "quantity": "1"}],
        }

        self.assertEqual(self.change_order(row, "receive", **body).status_code, 400)
        self.assertEqual(self.receive(row, 1, key="k" * 65).status_code, 400)
        self.assert_untouched(row)

        self.received(row, 1, key="k" * 64)

    def test_goods_bought_before_they_were_entered_keep_their_day(self) -> None:
        row = self.place(status=Status.APPROVED)
        bought_on = str(self.today - datetime.timedelta(days=2))
        placed = self.change_order(row, "order", order_date=bought_on)
        self.assertEqual(placed.status_code, 200, placed.content)

        receipt = self.received(row, 10, received_on=bought_on)

        self.assertEqual(receipt["received_on"], bought_on)

    def test_the_day_is_from_the_order_to_today(self) -> None:
        row = self.place()
        day = datetime.timedelta(days=1)
        cases = (
            (self.today + day, IN_THE_FUTURE),
            (self.placed_on - day, receiving.BEFORE_ORDER),
        )
        for received_on, issue in cases:
            with self.subTest(issue):
                response = self.receive(row, 1, received_on=str(received_on))
                self.assert_says(response, received_on=issue)
                self.assert_untouched(row)

        self.received(row, 1, received_on=str(self.placed_on))
        self.received(row, 1, received_on=str(self.today))

    def test_an_item_that_takes_no_stock_refuses_the_whole_receipt(self) -> None:
        cases = (
            ({"status": StockItemStatus.INACTIVE}, INACTIVE_ITEM),
            ({"deleted_at": timezone.now()}, UNKNOWN_ITEM),
        )
        for change, issue in cases:
            with self.subTest(issue):
                pens = stock_item(self.tenant, campus=self.campus)
                row = self.place(
                    {"stock_item": self.paper}, {"stock_item": pens}, self.laptops_line()
                )
                with tenant_context(self.tenant.id):
                    StockItem.objects.filter(pk=pens.pk).update(**change)

                self.assert_says(self.receive(row, 1, 1, 1), lines__1__id=issue)
                self.assert_untouched(row)

        self.received(row, 1, None, 1)

    def test_an_order_with_a_receipt_cannot_be_canceled(self) -> None:
        row, untouched = self.place(), self.place()
        self.received(row, 1)

        refused = self.change_order(row, "cancel", cancel_reason="Too late")

        self.assert_says(refused, status=NOT_CANCELABLE)
        self.assertEqual(self.stored_order(row).status, Status.PARTIALLY_RECEIVED)
        canceled = self.change_order(untouched, "cancel", cancel_reason="In time")
        self.assertEqual(canceled.status_code, 200, canceled.content)


class RetryTests(ReceivingTestCase):
    def test_retry_with_the_same_key_receives_once(self) -> None:
        row = self.place({"stock_item": self.paper}, self.laptops_line())

        first = self.received(row, 3, 1, key="delivery-1")
        again = self.received(row, 3, 1, key="delivery-1")

        self.assertEqual(again, first)
        self.assertEqual(self.received_so_far(row), [3, 1])
        self.assertEqual(self.receipt_counts(), (1, 2))
        self.assertEqual(self.holding(self.paper), (3, Decimal("2.50")))
        self.assertEqual(len(self.assets_of(row)), 1)
        # `audit_entry` fails on a second entry.
        self.audit_entry("receive", row)

    def test_a_retry_after_the_order_is_over_answers_with_the_stored_receipt(self) -> None:
        completed, closed = self.place(), self.place()

        first = self.received(completed, 10, key="all")
        self.assertEqual(self.stored_order(completed).status, Status.RECEIVED)
        self.assertEqual(self.received(completed, 10, key="all"), first)

        first = self.received(closed, 4, key="some")
        self.assertEqual(self.close(closed).status_code, 200)
        self.assertEqual(self.received(closed, 4, key="some"), first)

        self.assertEqual(self.receipt_counts(), (2, 2))
        self.assertEqual(self.stored_order(closed).status, Status.CLOSED_SHORT)

    def test_a_key_used_with_anything_else_is_refused(self) -> None:
        pens = stock_item(self.tenant, campus=self.campus)
        lines = [{"stock_item": self.paper}, {"stock_item": pens}]
        row, other = self.place(*lines), self.place(*lines)
        first = self.received(row, 3, key="k", delivery_note_no="DN-1")
        yesterday = str(self.today - datetime.timedelta(days=1))
        cases = {
            "date": (row, [3], {"received_on": yesterday}),
            "delivery note": (row, [3], {"delivery_note_no": "DN-2"}),
            "quantity": (row, [4], {}),
            "line": (row, [None, 3], {}),
            "one more line": (row, [3, 1], {}),
            "order": (other, [3], {}),
        }
        for name, (order, quantities, change) in cases.items():
            with self.subTest(name):
                body = {"delivery_note_no": "DN-1"} | change
                self.assert_key_reused(self.receive(order, *quantities, key="k", **body))

        self.assertEqual(self.received(row, 3, key="k", delivery_note_no="DN-1"), first)
        self.assertEqual(self.received_so_far(row), [3, 0])
        self.assertEqual(self.received_so_far(other), [0, 0])
        self.assertEqual(self.receipt_counts(), (1, 1))


class ReceivingAccessTests(ReceivingTestCase):
    def test_default_roles(self) -> None:
        cases = (
            ("store_keeper", 200, 200, 200),
            ("school_admin", 403, 403, 200),
            ("teacher", 403, 403, 403),
        )
        for slug, receive, close, read in cases:
            with self.subTest(slug):
                row = self.place()
                caller = UserFactory(tenant=self.tenant)
                grant_default_role(caller, slug)
                partly = self.place(status=Status.PARTIALLY_RECEIVED)
                authenticate(self.client, caller)
                self.assertEqual(self.receive(row, 1).status_code, receive)
                self.assertEqual(self.close(partly).status_code, close)
                self.assertEqual(self.client.get(self.receipts_url(row)).status_code, read)
                self.assertEqual(self.client.get(self.history_url(self.paper)).status_code, read)

    def test_each_route_asks_for_its_own_key(self) -> None:
        row = self.place()
        partly = self.place(status=Status.PARTIALLY_RECEIVED)
        calls = {
            "receive": ((VIEW, RECEIVE), lambda: self.receive(row, 1)),
            "close": ((VIEW, UPDATE), lambda: self.close(partly)),
            "receipts": ((VIEW,), lambda: self.client.get(self.receipts_url(row))),
            "history": ((VIEW_STOCK,), lambda: self.client.get(self.history_url(self.paper))),
        }
        every_key = {VIEW, UPDATE, RECEIVE, VIEW_STOCK}
        for name, (needed, call) in calls.items():
            with self.subTest(name):
                without = UserFactory(tenant=self.tenant)
                grant(without, *(every_key - {needed[-1]}))
                authenticate(self.client, without)
                self.assertEqual(call().status_code, 403)

                holder = UserFactory(tenant=self.tenant)
                grant(holder, *needed)
                authenticate(self.client, holder)
                self.assertEqual(call().status_code, 200)

    def test_another_campus_is_not_found(self) -> None:
        elsewhere = campus(self.tenant)
        item = stock_item(self.tenant, campus=elsewhere)
        there = self.place({"stock_item": item}, campus=elsewhere)
        partly = self.place(
            {"stock_item": item}, campus=elsewhere, status=Status.PARTIALLY_RECEIVED
        )
        here, partly_here = self.place(), self.place(status=Status.PARTIALLY_RECEIVED)
        caller = UserFactory(tenant=self.tenant)
        grant(caller, *self.keys, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, caller)
        cases = {
            "receive": (lambda row: self.receive(row, 1), there, here),
            "close": (self.close, partly, partly_here),
            "receipts": (lambda row: self.client.get(self.receipts_url(row)), there, here),
            "history": (lambda row: self.client.get(self.history_url(row)), item, self.paper),
        }
        for name, (call, hidden, visible) in cases.items():
            with self.subTest(name):
                self.assertEqual(call(hidden).status_code, 404)
                self.assertEqual(call(visible).status_code, 200)
        self.assertEqual(self.received_so_far(there), [0])
        self.assertEqual(self.stored_order(partly).status, Status.PARTIALLY_RECEIVED)

    def test_an_action_follows_the_campus_of_its_own_key(self) -> None:
        elsewhere = campus(self.tenant)
        item = stock_item(self.tenant, campus=elsewhere)
        row = self.place({"stock_item": item}, campus=elsewhere)
        caller = UserFactory(tenant=self.tenant)
        grant(caller, VIEW)
        grant(caller, RECEIVE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        authenticate(self.client, caller)

        self.assertEqual(self.client.get(self.receipts_url(row)).status_code, 200)
        self.assertEqual(self.receive(row, 1).status_code, 404)
        self.assertEqual(self.received_so_far(row), [0])
