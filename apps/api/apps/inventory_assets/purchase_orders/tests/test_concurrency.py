"""Orders written while another connection holds an uncommitted change (L30)."""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal

from apps.inventory_assets.models import (
    PurchaseOrder,
    PurchaseOrderStatus,
    PurchaseReceipt,
    StockItem,
)
from apps.inventory_assets.purchase_orders.services.approval import approve_order, submit_order
from apps.inventory_assets.purchase_orders.services.drafts import NOT_DRAFT, create_draft
from apps.inventory_assets.purchase_orders.services.receiving import ReceivedLine, receive_order
from apps.inventory_assets.stock_items.services import UNIT_ON_ORDER
from apps.inventory_assets.stock_movements.services import lock_items
from apps.inventory_assets.tests.base import PURCHASE_ORDERS_URL, STOCK_ITEMS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    campus,
    configure_inventory,
    grant,
    order_state,
    purchase_order,
    stock_item,
    supplier,
)
from core.notifications.models import Notification
from core.tenancy.context import tenant_atomic


class PurchaseOrderRaceTests(InventoryConcurrencyTestCase):
    keys = (
        "inventory.purchase-order.view",
        "inventory.purchase-order.create",
        "inventory.purchase-order.update",
        "inventory.purchase-order.approve",
    )

    def test_two_drafts_at_once_get_different_numbers(self) -> None:
        with tenant_atomic(self.tenant.id):
            header = {
                "supplier_id": supplier(self.tenant).pk,
                "campus_id": campus(self.tenant).pk,
            }

        def draft_first() -> None:
            create_draft(header, lines=[], tenant_id=self.tenant.pk, user=self.user)

        response = self.post_during(draft_first, PURCHASE_ORDERS_URL, header)

        self.assertEqual(response.status_code, 201, response.content)
        year = self.tenant.local_date().year
        with tenant_atomic(self.tenant.id):
            numbers = sorted(PurchaseOrder.objects.values_list("po_no", flat=True))
        self.assertEqual(numbers, [f"PO-{year}-00001", f"PO-{year}-00002"])
        self.assertEqual(response.json()["data"]["po_no"], numbers[1])

    def test_an_edit_that_waited_for_a_status_change_is_refused(self) -> None:
        with tenant_atomic(self.tenant.id):
            row = purchase_order(self.tenant)

        def submit() -> None:
            PurchaseOrder.objects.filter(pk=row.pk).update(
                **order_state(PurchaseOrderStatus.PENDING_APPROVAL)
            )

        body = {"notes": "Too late", "lines": []}
        response = self.patch_during(submit, f"{PURCHASE_ORDERS_URL}/{row.pk}", body)

        self.assert_says(response, "status", NOT_DRAFT)
        with tenant_atomic(self.tenant.id):
            row.refresh_from_db()
            self.assertEqual((row.notes, row.lines.count()), ("", 1))
            self.assertEqual(row.total_amount, Decimal(25))

    def test_two_approvers_at_once_record_one_decision(self) -> None:
        with tenant_atomic(self.tenant.id):
            buyer, first = UserFactory.create_batch(2, tenant=self.tenant)
            grant(first, "inventory.purchase-order.approve")
            row = purchase_order(
                self.tenant,
                status=PurchaseOrderStatus.PENDING_APPROVAL,
                created_by=buyer.pk,
                submitted_by=buyer.pk,
            )

        def approve_first() -> None:
            approve_order(PurchaseOrder.objects.all(), row.pk, seen=row.updated_at, user=first)

        body = {"updated_at": row.updated_at.isoformat()}
        response = self.post_during(approve_first, f"{PURCHASE_ORDERS_URL}/{row.pk}:approve", body)

        self.assertEqual(response.status_code, 409, response.content)
        with tenant_atomic(self.tenant.id):
            row.refresh_from_db()
            told = Notification.objects.filter(event_key="inventory.po-decision")
            self.assertEqual([notice.user_id for notice in told], [buyer.pk])
        self.assertEqual((row.status, row.approved_by), ("approved", first.pk))


class UnitRaceTests(InventoryConcurrencyTestCase):
    """A unit change and a submission of the same item: the order keeps the item's unit."""

    keys = (
        "inventory.purchase-order.view",
        "inventory.purchase-order.update",
        "inventory.stock-item.view",
        "inventory.stock-item.update",
    )

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            configure_inventory(self.tenant, po_auto_approve_limit="1000")
            self.item = stock_item(self.tenant, unit="ream")
            self.row = purchase_order(self.tenant, lines=[{"stock_item": self.item}])

    def assert_both_say(self, unit: str) -> None:
        with tenant_atomic(self.tenant.id):
            line = self.row.lines.select_related("stock_item").get()
        self.assertEqual((line.item_unit, line.stock_item.unit), (unit, unit))

    def test_a_unit_change_that_waited_for_a_submission_is_refused(self) -> None:
        def submit() -> None:
            submit_order(
                PurchaseOrder.objects.all(),
                self.row.pk,
                seen=self.row.updated_at,
                user=self.user,
            )

        response = self.patch_during(submit, f"{STOCK_ITEMS_URL}/{self.item.pk}", {"unit": "box"})

        self.assert_says(response, "unit", UNIT_ON_ORDER)
        self.assert_both_say("ream")

    def test_a_submission_that_waited_for_a_unit_change_copies_the_new_unit(self) -> None:
        def change_unit() -> None:
            StockItem.objects.filter(pk=self.item.pk).update(unit="box")

        body = {"updated_at": self.row.updated_at.isoformat()}
        response = self.post_during(
            change_unit, f"{PURCHASE_ORDERS_URL}/{self.row.pk}:submit", body
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assert_both_say("box")


class ReceivingRaceTests(InventoryConcurrencyTestCase):
    keys = ("inventory.purchase-order.view", "inventory.purchase-order.receive")

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            self.row = self.place()

    def place(self, *items: StockItem) -> PurchaseOrder:
        """A placed order for 10 of each item, or of one new item; inside a transaction."""
        lines = [{"stock_item": item} for item in items] or None
        return purchase_order(
            self.tenant,
            lines=lines,
            status=PurchaseOrderStatus.ORDERED,
            order_date=self.tenant.local_date(),
        )

    def receive_first(self, row: PurchaseOrder, quantity: int, key: str) -> Callable[[], None]:
        def receive() -> None:
            receive_order(
                PurchaseOrder.objects.all(),
                row.pk,
                seen=row.updated_at,
                received_on=self.tenant.local_date(),
                delivery_note_no="",
                lines=[ReceivedLine(line.pk, Decimal(quantity)) for line in row.lines.all()],
                request_key=key,
                user=self.user,
            )

        return receive

    def receive_during(
        self, change: Callable[[], None], row: PurchaseOrder, quantity: int, key: str, **options
    ):
        with tenant_atomic(self.tenant.id):
            lines = [{"id": str(line.pk), "quantity": str(quantity)} for line in row.lines.all()]
        body = {
            "updated_at": row.updated_at.isoformat(),
            "received_on": str(self.tenant.local_date()),
            "lines": lines,
        }
        url = f"{PURCHASE_ORDERS_URL}/{row.pk}:receive"
        return self.post_during(change, url, body, HTTP_IDEMPOTENCY_KEY=key, **options)

    def assert_received(self, row: PurchaseOrder, quantity: int, *, receipts: int) -> None:
        """On the order line, in the store and in the number of receipts."""
        with tenant_atomic(self.tenant.id):
            line = row.lines.select_related("stock_item").get()
            self.assertEqual(line.received_quantity, quantity)
            self.assertEqual(line.stock_item.current_quantity, quantity)
            self.assertEqual(row.receipts.count(), receipts)

    def test_same_key_on_two_connections_receives_3_of_10_once(self) -> None:
        first = self.receive_first(self.row, 3, "delivery-1")

        response = self.receive_during(first, self.row, 3, "delivery-1")

        self.assertEqual(response.status_code, 200, response.content)
        self.assert_received(self.row, 3, receipts=1)
        with tenant_atomic(self.tenant.id):
            receipt = PurchaseReceipt.objects.get()
        self.assertEqual(response.json()["data"]["id"], str(receipt.pk))

    def test_a_receipt_that_waited_for_another_is_refused(self) -> None:
        # Together they fit, so only the version the second page showed can refuse it.
        first = self.receive_first(self.row, 4, "delivery-1")

        response = self.receive_during(first, self.row, 4, "delivery-2")

        self.assertEqual(response.status_code, 409, response.content)
        self.assert_received(self.row, 4, receipts=1)

    def test_the_same_key_on_two_orders_at_once_is_refused_for_the_second(self) -> None:
        with tenant_atomic(self.tenant.id):
            other = self.place()

        response = self.receive_during(self.receive_first(self.row, 3, "k"), other, 3, "k")

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_reused")
        self.assert_received(self.row, 3, receipts=1)
        self.assert_received(other, 0, receipts=0)

    def test_stock_items_are_locked_by_id_whatever_the_order_of_the_lines(self) -> None:
        with tenant_atomic(self.tenant.id):
            place = campus(self.tenant)
            items = [stock_item(self.tenant, campus=place) for _ in range(2)]
            low, high = sorted(items, key=lambda item: item.pk)
            row = self.place(high, low)

        # A request that already held `high` while waiting for `low` would deadlock here.
        response = self.receive_during(
            lambda: lock_items(low.pk), row, 1, "k", then=lambda: lock_items(high.pk)
        )

        self.assertEqual(response.status_code, 200, response.content)
