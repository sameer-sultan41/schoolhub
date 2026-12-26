"""The request service as another caller uses it, and what the database itself refuses."""

from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.inventory_assets.models import StockRequest, StockRequestItem
from apps.inventory_assets.stock_movements.services import MALFORMED_QUANTITY
from apps.inventory_assets.stock_requests.services import (
    Line,
    reject_request,
    submit_request,
)
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import staff_member, stock_item, stock_request
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context


class SubmitRequestTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("inventory.stock-request.create")
        staff_member(self.tenant, campus=self.campus, user_id=self.user.pk)
        self.item = stock_item(self.tenant, campus=self.campus)

    def submit(self, *lines: Line) -> StockRequest:
        with tenant_context(self.tenant.id):
            return submit_request(user=self.user, campus_id=self.campus.pk, lines=lines)

    def assert_refuses(self, detail: dict, *lines: Line) -> None:
        with self.assertRaises(DomainRuleViolation) as refusal:
            self.submit(*lines)
        self.assertEqual(refusal.exception.detail, detail)

    def test_a_quantity_must_be_above_zero_with_two_decimals(self) -> None:
        for quantity in ("0", "-1", "1.005"):
            with self.subTest(quantity):
                self.assert_refuses(
                    {"items.0.quantity": MALFORMED_QUANTITY}, Line(self.item.pk, Decimal(quantity))
                )
        self.assertEqual(self.submit(Line(self.item.pk, Decimal("0.01"))).status, "submitted")

    def test_a_request_needs_a_line(self) -> None:
        self.assert_refuses({"items": "List at least one item."})

    def test_a_rejection_needs_a_reason(self) -> None:
        row = stock_request(self.tenant)
        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation) as refusal,
        ):
            reject_request(row, actor_id=self.user.pk, note=" \n")

        self.assertEqual(refusal.exception.detail, {"decision_note": "Say why it is rejected."})
        self.assertEqual(self.stored_request(row).status, "submitted")


class StockRequestConstraintTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.item = stock_item(self.tenant, campus=self.campus)
        self.staff = staff_member(self.tenant, campus=self.campus)

    def create(self, **fields) -> StockRequest:
        """A request row with exactly ``fields``: no decision is filled in."""
        with tenant_context(self.tenant.id):
            return StockRequest.objects.create(
                tenant=self.tenant, campus=self.campus, requested_by_staff=self.staff, **fields
            )

    def add_line(self, request: StockRequest, **fields) -> StockRequestItem:
        values = {"stock_item": self.item, "quantity": Decimal(4)}
        with tenant_context(self.tenant.id):
            return StockRequestItem.objects.create(
                tenant=self.tenant, stock_request=request, **(values | fields)
            )

    def test_a_status_carries_its_decision(self) -> None:
        none: dict = {}
        decided = {"decided_by": uuid.uuid4(), "decided_at": timezone.now()}
        half = {"decided_by": uuid.uuid4()}
        other_half = {"decided_at": timezone.now()}
        noted = decided | {"decision_note": "No"}
        blank = decided | {"decision_note": " \n"}
        accepted = {
            "submitted": [none],
            "approved": [decided],
            "rejected": [noted],
            "partially_issued": [none, decided],
            "issued": [none, decided],
            "canceled": [none, decided],
        }
        for status, allowed in accepted.items():
            for fields in (none, decided, half, other_half, noted, blank):
                with self.subTest(status, fields=sorted(fields), note=fields.get("decision_note")):
                    if fields in allowed:
                        self.create(status=status, **fields)
                        continue
                    with (
                        self.assertRaisesRegex(IntegrityError, "stock_requests_decision_complete"),
                        transaction.atomic(),
                    ):
                        self.create(status=status, **fields)

    def test_the_database_bounds_a_line(self) -> None:
        cases = (
            ("stock_request_items_quantity_positive", {"quantity": Decimal(0)}),
            ("stock_request_items_issued_within", {"issued_quantity": Decimal("4.01")}),
            ("stock_request_items_issued_within", {"issued_quantity": Decimal(-1)}),
        )
        for constraint, fields in cases:
            with (
                self.subTest(fields),
                self.assertRaisesRegex(IntegrityError, constraint),
                transaction.atomic(),
            ):
                self.add_line(self.create(), **fields)

        self.add_line(self.create(), issued_quantity=Decimal(4))

    def test_the_database_keeps_an_item_once_per_request(self) -> None:
        first = self.create()
        self.add_line(first)

        with (
            self.assertRaisesRegex(IntegrityError, "stock_request_items_item_unique"),
            transaction.atomic(),
        ):
            self.add_line(first)

        self.add_line(self.create())
