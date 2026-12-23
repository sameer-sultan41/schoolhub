"""What the database itself refuses about an order and its lines."""

from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.inventory_assets.models import PurchaseOrder, PurchaseOrderItem
from apps.inventory_assets.models import PurchaseOrderStatus as Status
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    asset_category,
    order_state,
    purchase_order,
    stock_item,
    supplier,
)
from core.tenancy.context import tenant_context


class PurchaseOrderConstraintTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.supplier = supplier(self.tenant)

    def create(self, **fields) -> PurchaseOrder:
        values = {"po_no": uuid.uuid4().hex, "supplier": self.supplier, "campus": self.campus}
        with tenant_context(self.tenant.id):
            return PurchaseOrder.objects.create(tenant=self.tenant, **(values | fields))

    def assert_breaks(self, constraint: str, **fields) -> None:
        with self.assertRaisesRegex(IntegrityError, constraint), transaction.atomic():
            self.create(**fields)

    def test_a_number_is_used_once_per_school_in_any_letter_case(self) -> None:
        self.create(po_no="PO-A", deleted_at=timezone.now())
        purchase_order(TenantFactory(), po_no="PO-B")

        self.assert_breaks("purchase_orders_no_unique", po_no="po-a")
        self.create(po_no="PO-B")

    def test_the_total_is_the_subtotal_and_the_tax(self) -> None:
        name = "purchase_orders_amounts_add_up"
        self.assert_breaks(name, subtotal=10, tax_amount=2, total_amount=11)
        self.assert_breaks(name, subtotal=10, tax_amount=-2, total_amount=8)
        self.assert_breaks(name, subtotal=-1, tax_amount=2, total_amount=1)
        self.create(subtotal=10, tax_amount=2, total_amount=12)

    def test_nobody_approves_an_order_they_wrote_or_submitted(self) -> None:
        name = "purchase_orders_not_self_approved"
        writer, submitter, approver = (uuid.uuid4() for _ in range(3))
        people = order_state(Status.APPROVED) | {"created_by": writer, "submitted_by": submitter}

        self.assert_breaks(name, **(people | {"approved_by": writer}))
        self.assert_breaks(name, **(people | {"approved_by": submitter}))
        self.create(**(people | {"approved_by": approver}))

    def assert_field_rule(self, constraint: str, broken: dict[str, tuple[Status, ...]]) -> None:
        """Each field, set when its status leaves it empty and the reverse, breaks the rule."""
        filled = order_state(Status.ORDERED) | {
            "approval_tier": {"up_to": None, "role_ids": []},
            "cancel_reason": "Changed plans",
            "closed_short_reason": "The rest never came",
        }
        for field, statuses in broken.items():
            for status in statuses:
                state = order_state(status)
                empty = "" if field.endswith("_reason") else None
                state[field] = empty if state[field] else filled[field]
                with self.subTest(field, status=status):
                    self.assert_breaks(constraint, **state)

    def test_every_status_is_accepted_with_the_fields_it_needs(self) -> None:
        for status in Status:
            with self.subTest(status):
                self.create(**order_state(status))
        self.create(decision_note="Too many")  # A rejected order.

    def test_a_canceled_order_keeps_what_it_had_reached(self) -> None:
        canceled = {"status": Status.CANCELED, "cancel_reason": "Changed plans"}
        for status in (Status.DRAFT, Status.PENDING_APPROVAL, Status.APPROVED, Status.ORDERED):
            with self.subTest(status):
                self.create(**(order_state(status) | canceled))
        automatic = {"auto_approved": True, "approved_by": None}
        self.create(**(order_state(Status.APPROVED) | automatic | canceled))

    def test_the_submission_follows_the_status(self) -> None:
        statuses = tuple(status for status in Status if status != Status.CANCELED)
        self.assert_field_rule(
            "purchase_orders_submission",
            {
                "submitted_by": statuses,
                "submitted_at": statuses,
                "approval_tier": (Status.DRAFT,),
            },
        )

    def test_the_approval_follows_the_status(self) -> None:
        name = "purchase_orders_approval"
        statuses = tuple(Status)
        self.assert_field_rule(name, {"approved_by": statuses, "approved_at": statuses})
        for status in statuses:
            with self.subTest("auto_approved", status=status):
                self.assert_breaks(name, **(order_state(status) | {"auto_approved": True}))
        for status in (Status.DRAFT, Status.PENDING_APPROVAL):
            for way in ({"approved_by": uuid.uuid4()}, {"auto_approved": True}):
                state = order_state(status) | {"approved_at": timezone.now()} | way
                with self.subTest("a whole approval", status=status, way=[*way]):
                    self.assert_breaks(name, **state)

    def test_the_order_date_follows_the_status(self) -> None:
        statuses = tuple(status for status in Status if status != Status.CANCELED)
        self.assert_field_rule(
            "purchase_orders_ordered", {"order_date": statuses, "ordered_at": statuses}
        )

    def test_a_reason_is_given_exactly_when_the_status_needs_one(self) -> None:
        cases = (
            ("purchase_orders_cancel_reason", "cancel_reason", Status.CANCELED),
            ("purchase_orders_closed_short_reason", "closed_short_reason", Status.CLOSED_SHORT),
        )
        for name, field, needs_it in cases:
            self.assert_field_rule(name, {field: tuple(Status)})
            with self.subTest(field, reason="blank"):
                self.assert_breaks(name, **(order_state(needs_it) | {field: "  "}))


class PurchaseOrderItemConstraintTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.order = purchase_order(self.tenant, lines=[], campus=self.campus)
        paper = stock_item(self.tenant, campus=self.campus)
        amounts = {"quantity": 4, "unit_price": 1, "line_total": 4}
        self.stock_line = {"item_type": "stock_item", "stock_item": paper} | amounts
        self.asset_line = {
            "item_type": "asset",
            "asset_category": asset_category(self.tenant),
            "description": "Laptop",
        } | amounts

    def add(self, line: dict, line_no: int = 1) -> None:
        with tenant_context(self.tenant.id):
            PurchaseOrderItem.objects.create(
                tenant=self.tenant, purchase_order=self.order, line_no=line_no, **line
            )

    def assert_breaks(self, constraint: str, line: dict, line_no: int = 1) -> None:
        with self.assertRaisesRegex(IntegrityError, constraint), transaction.atomic():
            self.add(line, line_no)

    def test_a_line_number_is_used_once_per_order(self) -> None:
        self.add(self.stock_line)

        self.assert_breaks("purchase_order_items_no_unique", self.asset_line)
        self.add(self.asset_line, 2)

    def test_a_stock_item_is_on_an_order_once(self) -> None:
        self.add(self.stock_line)

        self.assert_breaks("purchase_order_items_stock_once", self.stock_line, 2)
        self.add(self.asset_line, 2)
        self.add(self.asset_line, 3)

    def test_a_line_has_the_fields_of_its_type_only(self) -> None:
        category = self.asset_line["asset_category"]
        paper = self.stock_line["stock_item"]
        cases = (
            self.stock_line | {"stock_item": None},
            self.stock_line | {"asset_category": category},
            self.stock_line | {"description": "A4"},
            self.asset_line | {"asset_category": None},
            self.asset_line | {"stock_item": paper},
            self.asset_line | {"description": " "},
            self.asset_line | {"item_type": "service"},
        )
        for line in cases:
            with self.subTest(line):
                self.assert_breaks("purchase_order_items_type_fields", line)

    def test_amounts_are_not_negative(self) -> None:
        for change in ({"quantity": 0}, {"unit_price": -1}, {"line_total": -1}):
            with self.subTest(change):
                self.assert_breaks("purchase_order_items_amounts", self.stock_line | change)

    def test_assets_are_whole_and_at_most_200(self) -> None:
        for quantity in (Decimal("1.5"), 201):
            with self.subTest(quantity):
                line = self.asset_line | {"quantity": quantity}
                self.assert_breaks("purchase_order_items_asset_whole", line)
        self.add(self.asset_line | {"quantity": 200})
        self.add(self.stock_line | {"quantity": Decimal("201.5")}, 2)

    def test_no_more_is_received_than_ordered(self) -> None:
        for received in (-1, Decimal("4.01")):
            with self.subTest(received):
                line = self.stock_line | {"received_quantity": received}
                self.assert_breaks("purchase_order_items_received", line)
        self.add(self.stock_line | {"received_quantity": 4})
