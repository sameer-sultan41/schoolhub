"""An action on an order carries the version its user saw (ADR-0051)."""

from __future__ import annotations

from decimal import Decimal

from apps.inventory_assets.models import PurchaseOrder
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
    supplier,
)


class OrderVersionTestCase(ReceivingTestCase):
    """``self.user`` keeps the store; two others may approve."""

    keys = (VIEW, UPDATE, RECEIVE)

    def setUp(self) -> None:
        super().setUp()
        self.first, self.second = UserFactory.create_batch(2, tenant=self.tenant)
        for approver in (self.first, self.second):
            grant(approver, VIEW, APPROVE)

    def seen(self, row: PurchaseOrder) -> str:
        """The version on the page of somebody who opens the order now."""
        return self.retrieve(row).json()["data"]["updated_at"]

    def act(self, row: PurchaseOrder, action: str, *, user=None, **body):
        authenticate(self.client, user or self.user)
        response = self.change_order(row, action, **body)
        authenticate(self.client, self.user)
        return response

    def acted(self, row: PurchaseOrder, action: str, **options) -> dict:
        response = self.act(row, action, **options)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def assert_stale(self, response, row: PurchaseOrder, before: PurchaseOrder) -> None:
        """A 409 that left the order as it was in ``before``."""
        self.assertEqual(response.status_code, 409, response.content)
        self.assertEqual(response.json()["error"]["code"], "conflict")
        stored = self.stored_order(row)
        for field in ("status", "approved_by", "total_amount", "updated_at"):
            self.assertEqual(getattr(stored, field), getattr(before, field), field)


class StaleActionTests(OrderVersionTestCase):
    def test_an_order_changed_since_it_was_opened_is_not_decided(self) -> None:
        row = self.place(status=Status.DRAFT)
        self.acted(row, "submit")
        seen = self.seen(row)
        self.acted(row, "reject", user=self.second, decision_note="Order more")
        self.edited(row, lines=[self.stock_line(quantity="100")])
        self.acted(row, "submit")
        before = self.stored_order(row)
        self.assertEqual((before.status, before.total_amount), (Status.PENDING_APPROVAL, 250))

        for action, body in (("approve", {}), ("reject", {"decision_note": "No"})):
            with self.subTest(action):
                refused = self.act(row, action, user=self.first, updated_at=seen, **body)
                self.assert_stale(refused, row, before)

        approved = self.acted(row, "approve", user=self.first, updated_at=self.seen(row))
        self.assertEqual(approved["status"], "approved")

    def test_lines_a_colleague_changed_are_not_submitted(self) -> None:
        # Within the limit, so submitting would approve them too.
        configure_inventory(self.tenant, po_auto_approve_limit="1000")
        row = self.place(status=Status.DRAFT)
        seen = self.seen(row)
        self.edited(row, lines=[self.stock_line(quantity="100")])
        before = self.stored_order(row)

        self.assert_stale(self.act(row, "submit", updated_at=seen), row, before)

        self.assertEqual(self.acted(row, "submit", updated_at=self.seen(row))["status"], "approved")

    def test_the_version_is_checked_before_any_other_rule(self) -> None:
        row = self.place(status=Status.PENDING_APPROVAL)
        seen = self.seen(row)
        self.acted(row, "approve", user=self.second)
        before = self.stored_order(row)

        self.assert_stale(self.act(row, "approve", user=self.first, updated_at=seen), row, before)

    def test_every_edit_gives_the_order_a_new_version(self) -> None:
        row = self.place(status=Status.DRAFT)
        changes = (
            {"lines": [self.stock_line(quantity="5", unit_price="5.00")]},  # The same total.
            {"supplier_id": str(supplier(self.tenant).pk)},
            {"tax_amount": "1.00"},
            {"notes": "Urgent"},
        )
        for change in changes:
            with self.subTest(change):
                seen = self.seen(row)
                self.assertNotEqual(self.edited(row, **change)["updated_at"], seen)

    def test_the_version_is_required(self) -> None:
        cases = {
            "submit": (Status.DRAFT, {}),
            "approve": (Status.PENDING_APPROVAL, {}),
            "reject": (Status.PENDING_APPROVAL, {"decision_note": "No"}),
        }
        for action, (status, body) in cases.items():
            row = self.place(status=status)
            authenticate(self.client, self.user if action == "submit" else self.first)
            url = f"{PURCHASE_ORDERS_URL}/{row.pk}:{action}"
            for name, version in (
                ("missing", {}),
                ("null", {"updated_at": None}),
                ("malformed", {"updated_at": "yesterday"}),
            ):
                with self.subTest(action, version=name):
                    response = self.client.post(url, body | version, format="json")
                    self.assertEqual(response.status_code, 400, response.content)
                    self.assertEqual(self.field_errors(response), {"updated_at"})
                    self.assertEqual(self.stored_order(row).status, status)
        authenticate(self.client, self.user)

        row = self.place()
        response = self.receive(row, 1, updated_at=None)
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.field_errors(response), {"updated_at"})
        self.assert_untouched(row)

    def test_the_list_shows_the_version_of_the_detail(self) -> None:
        row = self.place()

        (listed,) = self.list_of(PURCHASE_ORDERS_URL)

        self.assertEqual(listed["updated_at"], self.seen(row))


class StaleReceiptTests(OrderVersionTestCase):
    def test_a_delivery_entered_on_two_pages_is_received_once(self) -> None:
        row = self.place()
        seen = self.seen(row)

        self.received(row, 4, key="page-1", updated_at=seen)
        # Both fit in the 10 that were ordered.
        self.assertEqual(self.receive(row, 4, key="page-2", updated_at=seen).status_code, 409)

        self.assertEqual(self.received_so_far(row), [4])
        self.assertEqual(self.receipt_counts(), (1, 1))
        self.assertEqual(self.holding(self.paper), (4, Decimal("2.50")))
        self.received(row, 4, key="page-2", updated_at=self.seen(row))

    def test_a_receipt_that_leaves_the_status_alone_still_changes_the_version(self) -> None:
        row = self.place()
        self.received(row, 1)
        seen = self.seen(row)

        self.received(row, 2)

        self.assertEqual(self.stored_order(row).status, Status.PARTIALLY_RECEIVED)
        self.assertEqual(self.receive(row, 2, updated_at=seen).status_code, 409)
        self.assertEqual(self.received_so_far(row), [3])

    def test_a_retry_with_the_old_version_gets_its_first_answer(self) -> None:
        row = self.place()
        seen = self.seen(row)

        first = self.received(row, 4, key="delivery-1", updated_at=seen)
        again = self.received(row, 4, key="delivery-1", updated_at=seen)

        self.assertEqual(again, first)
        self.assertEqual(self.receipt_counts(), (1, 1))
        self.assertEqual(self.received_so_far(row), [4])
