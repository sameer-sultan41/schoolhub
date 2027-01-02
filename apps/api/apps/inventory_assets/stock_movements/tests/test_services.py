"""The stock ledger's own rules, called as another module's service would."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from decimal import Decimal

from django.db import IntegrityError, ProgrammingError, connection, transaction
from django.utils import timezone

from apps.inventory_assets.models import (
    PurchaseOrder,
    PurchaseOrderItem,
    StockItem,
    StockItemStatus,
    StockMovement,
)
from apps.inventory_assets.services import issue_stock
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    purchase_order,
    staff_member,
    stock_item,
)
from apps.staff_management.models import EmploymentStatus
from core.api.exceptions import DomainRuleViolation
from core.idempotency.services import IdempotencyKeyReused
from core.tenancy.context import tenant_context


class LedgerTestCase(StockTestCase):
    @contextmanager
    def refused(self, *fields: str) -> Iterator[None]:
        """The block raises a rule refusal naming exactly ``fields``."""
        with self.assertRaises(DomainRuleViolation) as caught:
            yield
        self.assertEqual(set(caught.exception.detail), set(fields))

    def order_line(self, order: PurchaseOrder) -> PurchaseOrderItem:
        with tenant_context(self.tenant.id):
            return order.lines.get()


class BalanceTests(LedgerTestCase):
    def test_balance_equals_the_sum_of_deltas_after_mixed_movements(self) -> None:
        item = stock_item(self.tenant)
        steps = (
            ("purchase_in", "10", {"unit_price": "5"}, "10"),
            ("issue_out", "2.50", {}, "7.5"),
            ("return_in", "1", {}, "8.5"),
            ("adjustment", "0.75", {"increase": False, "reason": "Count"}, "7.75"),
            ("adjustment", "3", {"increase": True, "reason": "Count"}, "10.75"),
            ("write_off", "4.25", {"reason": "Water damage"}, "6.5"),
        )
        for movement_type, quantity, fields, expected in steps:
            with self.subTest(movement_type):
                movement = self.post(item, movement_type, quantity, **fields)
                self.assertEqual(movement.balance_after, Decimal(expected))
                self.assertEqual(self.stored(item).current_quantity, Decimal(expected))

        movements = self.movements_of(item)
        self.assertEqual([row.movement_type for row in movements], [step[0] for step in steps])
        self.assertEqual(sum(row.quantity_delta for row in movements), Decimal("6.5"))

    def test_only_a_quantity_the_columns_can_hold_is_posted(self) -> None:
        item = stock_item(self.tenant, quantity=5)
        for quantity in ("0", "-1", "0.001", "1.005"):
            with self.subTest(quantity), self.refused("quantity"):
                self.post(item, "issue_out", quantity)
        with self.refused("quantity"):
            self.post(item, "adjustment", "9999999999.99", increase=True, reason="Count")

        self.assertEqual(self.stored(item).current_quantity, 5)
        self.assertEqual(len(self.movements_of(item)), 1)

    def test_an_adjustment_says_its_direction_and_reason(self) -> None:
        item = stock_item(self.tenant, quantity=5)
        with self.refused("increase"):
            self.post(item, "adjustment", 1, reason="Count")
        with self.refused("increase"):
            self.post(item, "issue_out", 1, increase=False)
        for movement_type, fields in (("adjustment", {"increase": True}), ("write_off", {})):
            with self.subTest(movement_type), self.refused("reason"):
                self.post(item, movement_type, 1, reason="  ", **fields)

        self.assertEqual(self.stored(item).current_quantity, 5)

    def test_an_unknown_type_is_refused(self) -> None:
        with self.refused("movement_type"):
            self.post(stock_item(self.tenant, quantity=5), "stolen", 1)


class AverageCostTests(LedgerTestCase):
    def test_average_cost_10_at_5_plus_10_at_7_is_6(self) -> None:
        item = stock_item(self.tenant)
        self.post(item, "purchase_in", 10, unit_price="5")

        second = self.post(item, "purchase_in", 10, unit_price="7")

        self.assertEqual(self.holding(item), (20, 6))
        self.assertEqual((second.unit_cost, second.average_cost_after), (7, 6))

    def test_the_average_is_rounded_half_up_to_two_decimals(self) -> None:
        # (1 x 1.00 + 1 x 1.01) / 2 = 1.005, which half-even would make 1.00.
        item = stock_item(self.tenant, quantity=1, unit_cost="1.00")

        self.post(item, "purchase_in", 1, unit_price="1.01")

        self.assertEqual(self.stored(item).unit_cost, Decimal("1.01"))

    def test_average_cost_restarts_from_the_new_price_when_stock_was_zero(self) -> None:
        item = stock_item(self.tenant, quantity=10, unit_cost=5)
        self.post(item, "issue_out", 10)
        self.assertEqual(self.holding(item), (0, 5))

        self.post(item, "purchase_in", 4, unit_price="8")

        self.assertEqual(self.holding(item), (4, 8))

    def test_stock_without_a_cost_takes_the_first_price(self) -> None:
        item = stock_item(self.tenant, quantity=10)

        self.post(item, "purchase_in", 5, unit_price="8")

        self.assertEqual(self.holding(item), (15, 8))

    def test_every_other_type_moves_at_the_current_average(self) -> None:
        item = stock_item(self.tenant, quantity=20, unit_cost=6)
        cases = (
            ("issue_out", {}),
            ("return_in", {}),
            ("write_off", {"reason": "Broken"}),
            ("adjustment", {"increase": False, "reason": "Count"}),
            ("adjustment", {"increase": True, "reason": "Count"}),
        )
        for movement_type, fields in cases:
            with self.subTest(movement_type, **fields):
                movement = self.post(item, movement_type, 3, **fields)
                self.assertEqual((movement.unit_cost, movement.average_cost_after), (6, 6))
                self.assertEqual(self.stored(item).unit_cost, 6)

    def test_a_purchase_needs_a_price_and_an_issue_takes_none(self) -> None:
        item = stock_item(self.tenant, quantity=5, unit_cost=2)
        cases = (("purchase_in", None), ("purchase_in", "-1"), ("issue_out", "3"))
        for movement_type, price in cases:
            with self.subTest(movement_type, price=price), self.refused("unit_price"):
                self.post(item, movement_type, 1, unit_price=price)

        self.assertEqual(self.holding(item), (5, 2))


class AppendOnlyTests(LedgerTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.item = stock_item(self.tenant, quantity=10)
        (self.movement,) = self.movements_of(self.item)

    def test_movement_cannot_be_updated_or_deleted(self) -> None:
        self.movement.reason = "Rewritten"
        rows = StockMovement.objects.filter(pk=self.movement.pk)
        attempts = {
            "save": self.movement.save,
            "delete": self.movement.delete,
            "update": lambda: rows.update(reason="Rewritten"),
            "bulk delete": lambda: rows.delete(),
        }
        for name, attempt in attempts.items():
            with (
                self.subTest(name),
                tenant_context(self.tenant.id),
                self.assertRaises(RuntimeError),
            ):
                attempt()

        for statement in (
            "UPDATE stock_movements SET reason = 'Rewritten'",
            "DELETE FROM stock_movements",
        ):
            with (
                self.subTest(statement),
                tenant_context(self.tenant.id),
                self.assertRaisesRegex(ProgrammingError, "permission denied"),
                transaction.atomic(),
                connection.cursor() as cursor,
            ):
                cursor.execute(statement)

        (stored,) = self.movements_of(self.item)
        self.assertEqual(stored.reason, "Opening balance")

    def test_the_database_refuses_a_negative_balance(self) -> None:
        with (
            tenant_context(self.tenant.id),
            self.assertRaisesRegex(IntegrityError, "stock_items_amounts_not_negative"),
            transaction.atomic(),
        ):
            StockItem.objects.filter(pk=self.item.pk).update(current_quantity=-1)

    def test_the_database_refuses_a_delta_that_does_not_fit_the_type(self) -> None:
        for movement_type, delta in (("issue_out", 2), ("return_in", -2), ("adjustment", 1)):
            with (
                self.subTest(movement_type),
                tenant_context(self.tenant.id),
                self.assertRaisesRegex(IntegrityError, "stock_movements_delta_matches_type"),
                transaction.atomic(),
            ):
                StockMovement.objects.create(
                    tenant=self.tenant,
                    stock_item=self.item,
                    movement_type=movement_type,
                    quantity=2,
                    quantity_delta=delta,
                    balance_after=2,
                    moved_at=timezone.now(),
                )

    def test_only_an_adjustment_is_opening_stock(self) -> None:
        with self.refused("movement_type"):
            self.post(self.item, "purchase_in", 1, unit_price="5", is_opening=True)
        with (
            tenant_context(self.tenant.id),
            self.assertRaisesRegex(IntegrityError, "stock_movements_opening_type"),
            transaction.atomic(),
        ):
            StockMovement.objects.create(
                tenant=self.tenant,
                stock_item=self.item,
                movement_type="return_in",
                quantity=1,
                quantity_delta=1,
                balance_after=1,
                moved_at=timezone.now(),
                is_opening=True,
            )

    def test_only_a_purchase_names_an_order_line(self) -> None:
        item = stock_item(self.tenant, quantity=5)
        line = self.order_line(purchase_order(self.tenant, lines=[{"stock_item": item}]))
        with self.refused("purchase_order_item_id"):
            self.post(item, "issue_out", 1, purchase_order_item_id=line.pk)
        with (
            tenant_context(self.tenant.id),
            self.assertRaisesRegex(IntegrityError, "stock_movements_purchase_line_type"),
            transaction.atomic(),
        ):
            StockMovement.objects.create(
                tenant=self.tenant,
                stock_item=item,
                movement_type="issue_out",
                quantity=1,
                quantity_delta=-1,
                balance_after=4,
                moved_at=timezone.now(),
                purchase_order_item=line,
            )
        self.assertEqual(self.stored(item).current_quantity, 5)

        bought = self.post(item, "purchase_in", 1, unit_price="5", purchase_order_item_id=line.pk)

        self.assertEqual(bought.purchase_order_item_id, line.pk)


class RequestKeyTests(LedgerTestCase):
    def test_the_same_key_and_request_returns_the_first_movement(self) -> None:
        item = stock_item(self.tenant)
        fields = {"unit_price": "5", "reference": "GRN-1", "request_key": "receipt-1"}

        first = self.post(item, "purchase_in", 10, **fields)
        second = self.post(item, "purchase_in", 10, **fields)

        self.assertEqual(first.pk, second.pk)
        self.assertEqual(self.holding(item), (10, 5))
        self.assertEqual(len(self.movements_of(item)), 1)

    def test_the_same_key_with_another_request_is_refused(self) -> None:
        item = stock_item(self.tenant)
        fields = {"unit_price": "5", "reference": "GRN-1", "request_key": "receipt-1"}
        self.post(item, "purchase_in", 10, **fields)

        changes = ({"unit_price": "6"}, {"reference": "GRN-2"}, {"reason": "Other"})
        for change in changes:
            with self.subTest(change), self.assertRaises(IdempotencyKeyReused):
                self.post(item, "purchase_in", 10, **(fields | change))
        with self.assertRaises(IdempotencyKeyReused):
            self.post(item, "purchase_in", 11, **fields)
        self.assertEqual(self.holding(item), (10, 5))

    def test_the_same_key_for_another_order_line_is_refused(self) -> None:
        item = stock_item(self.tenant)
        first_line, second_line = (
            self.order_line(purchase_order(self.tenant, lines=[{"stock_item": item}]))
            for _ in range(2)
        )
        fields = {"unit_price": "5", "request_key": "receipt-1"}
        first = self.post(item, "purchase_in", 1, purchase_order_item_id=first_line.pk, **fields)

        for other in ({}, {"purchase_order_item_id": second_line.pk}):
            with self.subTest(other), self.assertRaises(IdempotencyKeyReused):
                self.post(item, "purchase_in", 1, **fields, **other)

        retry = self.post(item, "purchase_in", 1, purchase_order_item_id=first_line.pk, **fields)
        self.assertEqual(retry.pk, first.pk)
        self.assertEqual(self.holding(item), (1, 5))

    def test_a_retry_that_drops_or_adds_a_price_is_refused(self) -> None:
        item = stock_item(self.tenant, quantity=10, unit_cost=5)
        fields = {"increase": True, "reason": "Count"}
        priced = {"unit_price": "7", "request_key": "priced"}
        self.post(item, "adjustment", 10, **fields, **priced)
        unpriced = self.post(item, "adjustment", 1, **fields, request_key="unpriced")

        with self.assertRaises(IdempotencyKeyReused):
            self.post(item, "adjustment", 10, **fields, request_key="priced")
        with self.assertRaises(IdempotencyKeyReused):
            self.post(item, "adjustment", 1, **fields, unit_price="7", request_key="unpriced")

        retry = self.post(item, "adjustment", 1, **fields, request_key="unpriced")
        self.assertEqual(retry.pk, unpriced.pk)
        self.assertEqual(self.holding(item), (21, 6))

    def test_an_unpriced_retry_is_answered_for_an_item_without_a_cost(self) -> None:
        item = stock_item(self.tenant)
        fields = {"increase": True, "reason": "Count", "request_key": "count-1"}

        first = self.post(item, "adjustment", 3, **fields)

        self.assertEqual(self.post(item, "adjustment", 3, **fields).pk, first.pk)

    def test_a_retry_is_answered_although_the_staff_member_was_deleted(self) -> None:
        item = stock_item(self.tenant, quantity=10)
        teacher = staff_member(self.tenant)
        fields = {"issued_to_staff_id": teacher.pk}
        first = self.post(item, "issue_out", 2, **fields, request_key="request-1")
        with tenant_context(self.tenant.id):
            teacher.deleted_at = timezone.now()
            teacher.save(update_fields=["deleted_at"])

        retry = self.post(item, "issue_out", 2, **fields, request_key="request-1")
        with self.refused("issued_to_staff_id"):
            self.post(item, "issue_out", 2, **fields, request_key="request-2")

        self.assertEqual(retry.pk, first.pk)
        self.assertEqual(self.stored(item).current_quantity, 8)

    def test_one_key_serves_each_item_and_type_once(self) -> None:
        first, second = (stock_item(self.tenant, quantity=10) for _ in range(2))

        for item in (first, second):
            self.post(item, "issue_out", 2, request_key="request-1")
        self.post(first, "return_in", 2, request_key="request-1")

        self.assertEqual(self.stored(first).current_quantity, 10)
        self.assertEqual(self.stored(second).current_quantity, 8)

    def test_a_retry_is_answered_although_the_stock_is_gone(self) -> None:
        item = stock_item(self.tenant, quantity=5)
        first = self.post(item, "issue_out", 5, request_key="request-1")

        self.assertEqual(self.post(item, "issue_out", 5, request_key="request-1").pk, first.pk)

    def test_the_database_refuses_a_second_movement_with_the_key(self) -> None:
        item = stock_item(self.tenant, quantity=5)
        first = self.post(item, "issue_out", 1, request_key="request-1")

        with (
            tenant_context(self.tenant.id),
            self.assertRaisesRegex(IntegrityError, "stock_movements_request_key_unique"),
            transaction.atomic(),
        ):
            StockMovement.objects.create(
                tenant=self.tenant,
                stock_item=item,
                movement_type=first.movement_type,
                quantity=1,
                quantity_delta=-1,
                balance_after=3,
                request_key="request-1",
                moved_at=timezone.now(),
            )


class StaffAndStatusTests(LedgerTestCase):
    def test_only_an_issue_or_a_return_names_a_staff_member(self) -> None:
        item = stock_item(self.tenant, quantity=10)
        teacher = staff_member(self.tenant)
        cases = (
            ("purchase_in", {"unit_price": "1"}),
            ("write_off", {"reason": "Broken"}),
            ("adjustment", {"increase": True, "reason": "Count"}),
        )
        for movement_type, fields in cases:
            with self.subTest(movement_type), self.refused("issued_to_staff_id"):
                self.post(item, movement_type, 1, issued_to_staff_id=teacher.pk, **fields)
        for movement_type in ("issue_out", "return_in"):
            movement = self.post(item, movement_type, 1, issued_to_staff_id=teacher.pk)
            self.assertEqual(movement.issued_to_staff_id, teacher.pk)

    def test_a_staff_member_who_left_returns_stock_but_receives_none(self) -> None:
        item = stock_item(self.tenant, quantity=10)
        leaver = staff_member(self.tenant, employment_status=EmploymentStatus.RESIGNED)

        with self.refused("issued_to_staff_id"):
            self.post(item, "issue_out", 1, issued_to_staff_id=leaver.pk)
        self.post(item, "return_in", 1, issued_to_staff_id=leaver.pk)

        self.assertEqual(self.stored(item).current_quantity, 11)

    def test_an_inactive_item_buys_nothing_but_uses_up_what_it_holds(self) -> None:
        item = stock_item(self.tenant, quantity=10, status=StockItemStatus.INACTIVE)

        with self.refused("stock_item_id"):
            self.post(item, "purchase_in", 1, unit_price="1")
        self.post(item, "issue_out", 4)
        self.post(item, "return_in", 1)
        self.post(item, "adjustment", 1, increase=True, reason="Count")
        self.post(item, "write_off", 2, reason="Broken")

        self.assertEqual(self.stored(item).current_quantity, 6)


class IssueStockTests(LedgerTestCase):
    """What transport and the stock requests call."""

    def issue(self, item_id: uuid.UUID, **fields) -> StockMovement:
        with tenant_context(self.tenant.id):
            return issue_stock(
                tenant_id=self.tenant.id,
                item_id=item_id,
                quantity=Decimal(3),
                actor_id=self.user.pk,
                **fields,
            )

    def test_it_issues_for_a_reference(self) -> None:
        item = stock_item(self.tenant, quantity=10)

        first = self.issue(item.pk, reference="vehicle-7", request_key="service-7")
        again = self.issue(item.pk, reference="vehicle-7", request_key="service-7")

        self.assertEqual(first.pk, again.pk)
        self.assertEqual((first.movement_type, first.reference), ("issue_out", "vehicle-7"))
        self.assertEqual(self.stored(item).current_quantity, 7)

    def test_a_missing_foreign_or_deleted_item_is_refused(self) -> None:
        cases = {
            "missing": uuid.uuid4(),
            "foreign": stock_item(TenantFactory(), quantity=10).pk,
            "deleted": stock_item(self.tenant, deleted_at=timezone.now()).pk,
        }
        for name, item_id in cases.items():
            with self.subTest(name), self.refused("stock_item_id"):
                self.issue(item_id)
