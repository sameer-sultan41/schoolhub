"""The adjustment service as another module calls it, and what the database itself refuses."""

from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.inventory_assets.models import StockAdjustment
from apps.inventory_assets.services import request_adjustment
from apps.inventory_assets.stock_adjustments.services import reject_adjustment
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    stock_adjustment,
    stock_item,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context


class RequestAdjustmentTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.adjustment_approver()
        self.item = stock_item(self.tenant, quantity=10)

    def call(self, **fields) -> StockAdjustment:
        values = {
            "tenant_id": self.tenant.pk,
            "item_id": self.item.pk,
            "kind": "adjustment",
            "quantity_delta": Decimal("-1.25"),
            "reason": "Counted again",
            "requested_by": self.user.pk,
        }
        with tenant_context(self.tenant.id):
            return request_adjustment(**(values | fields))

    def test_it_returns_the_pending_row(self) -> None:
        stored = self.stored_adjustment(self.call())

        self.assertEqual((stored.status, stored.stock_item_id), ("pending", self.item.pk))
        self.assertEqual((stored.kind, stored.quantity_delta), ("adjustment", Decimal("-1.25")))
        self.assertEqual((stored.reason, stored.requested_by), ("Counted again", self.user.pk))
        self.assertEqual(self.stored(self.item).current_quantity, 10)

    def test_a_request_that_breaks_a_rule_is_refused(self) -> None:
        foreign = stock_item(TenantFactory(), quantity=10)
        deleted = stock_item(self.tenant, deleted_at=timezone.now())
        cases = (
            ("kind", {"kind": "gift"}),
            ("quantity_delta", {"quantity_delta": Decimal(0)}),
            ("quantity_delta", {"quantity_delta": Decimal("-0.005")}),
            ("quantity_delta", {"kind": "write_off", "quantity_delta": Decimal(1)}),
            ("reason", {"reason": " \n"}),
            ("stock_item_id", {"item_id": uuid.uuid4()}),
            ("stock_item_id", {"item_id": foreign.pk}),
            ("stock_item_id", {"item_id": deleted.pk}),
        )
        for field, fields in cases:
            with self.subTest(fields), self.assertRaises(DomainRuleViolation) as refusal:
                self.call(**fields)
            self.assertEqual(set(refusal.exception.detail), {field})

    def test_a_rejection_without_a_note_is_refused(self) -> None:
        row = stock_adjustment(self.tenant, stock_item=self.item)
        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation) as refusal,
        ):
            reject_adjustment(row, actor_id=self.user.pk, note="  ")
        self.assertEqual(set(refusal.exception.detail), {"decision_note"})
        self.assertEqual(self.stored_adjustment(row).status, "pending")


class AdjustmentConstraintTests(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.item = stock_item(self.tenant, quantity=10)
        (self.movement,) = self.movements_of(self.item)
        self.decision = {"decided_by": uuid.uuid4(), "decided_at": timezone.now()}

    def assert_database_refuses(self, constraint: str, **fields) -> None:
        with self.assertRaisesRegex(IntegrityError, constraint), transaction.atomic():
            stock_adjustment(self.tenant, stock_item=self.item, **fields)

    def test_the_database_refuses_a_change_that_breaks_a_rule(self) -> None:
        cases = (
            ("stock_adjustments_delta_not_zero", {"quantity_delta": 0}),
            ("stock_adjustments_write_off_reduces", {"kind": "write_off", "quantity_delta": 1}),
            ("stock_adjustments_reason_not_blank", {"reason": ""}),
            ("stock_adjustments_reason_not_blank", {"reason": " \n"}),
        )
        for constraint, fields in cases:
            with self.subTest(fields):
                self.assert_database_refuses(constraint, **fields)

    def test_the_database_refuses_a_requester_who_decides(self) -> None:
        approved = {"status": "approved", "movement": self.movement} | self.decision
        rejected = {"status": "rejected", "decision_note": "No"} | self.decision
        for fields in (approved, rejected):
            with self.subTest(fields["status"]):
                self.assert_database_refuses(
                    "stock_adjustments_two_people",
                    **(fields | {"requested_by": self.decision["decided_by"]}),
                )

    def test_the_database_refuses_an_incomplete_decision(self) -> None:
        approved = {"status": "approved", "movement": self.movement} | self.decision
        rejected = {"status": "rejected", "decision_note": "No"} | self.decision
        cases = (
            {"decided_by": uuid.uuid4()},
            {"decided_at": timezone.now()},
            {"decision_note": "No"},
            {"movement": self.movement},
            approved | {"decided_by": None},
            approved | {"decided_at": None},
            approved | {"movement": None},
            rejected | {"decided_by": None},
            rejected | {"decided_at": None},
            rejected | {"decision_note": " "},
            rejected | {"movement": self.movement},
        )
        for fields in cases:
            with self.subTest(fields):
                self.assert_database_refuses("stock_adjustments_decision_complete", **fields)

        # The complete rows are accepted, so each refusal comes from the field it changes.
        for fields in (approved, rejected):
            with self.subTest("complete", status=fields["status"]):
                stock_adjustment(self.tenant, stock_item=self.item, **fields)
