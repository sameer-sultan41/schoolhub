"""`POST /stock-movements:transfer`: one item's stock moved to another campus."""

from __future__ import annotations

from decimal import Decimal

from apps.inventory_assets.models import StockItem, StockItemStatus
from apps.inventory_assets.tests.base import StockTestCase
from apps.inventory_assets.tests.factories import campus, grant, stock_item
from core.rbac.models import RecordScope

VIEW = "inventory.stock-movement.view"
CREATE = "inventory.stock-movement.create"


class TransferTestCase(StockTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.source = stock_item(
            self.tenant, campus=self.campus, sku="Pen-1", quantity=10, unit_cost=8
        )

    def destination(self, **fields) -> StockItem:
        return stock_item(self.tenant, **({"sku": "PEN-1"} | fields))

    def assert_nothing_moved(self) -> None:
        self.assertEqual(self.holding(self.source), (10, 8))
        self.assertEqual(len(self.movements_of(self.source)), 1)


class TransferTests(TransferTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE)

    def test_a_transfer_writes_two_joined_and_audited_movements(self) -> None:
        annex = self.destination()

        response = self.transfer(self.source, annex, 4, reason="Annex is short")

        self.assertEqual(response.status_code, 201, response.content)
        outgoing, incoming = self.movements_of(self.source)[1], self.movements_of(annex)[0]
        data = response.json()["data"]
        self.assertEqual(data["outgoing"]["id"], str(outgoing.pk))
        self.assertEqual(data["incoming"]["id"], str(incoming.pk))
        self.assertEqual(
            (outgoing.movement_type, outgoing.quantity_delta, outgoing.balance_after),
            ("transfer_out", -4, 6),
        )
        self.assertEqual(
            (incoming.movement_type, incoming.quantity_delta, incoming.balance_after),
            ("transfer_in", 4, 4),
        )
        self.assertIsNotNone(outgoing.transfer_id)
        self.assertEqual(outgoing.transfer_id, incoming.transfer_id)
        self.assertEqual((outgoing.reason, incoming.reason), ("Annex is short",) * 2)
        self.assertEqual(self.stored(self.source).current_quantity, 6)
        for movement in (outgoing, incoming):
            self.assertEqual(
                self.audit_entry("create", movement).after["transfer_id"],
                str(outgoing.transfer_id),
            )

    def test_transfer_in_carries_the_source_average_cost(self) -> None:
        annex = self.destination(quantity=10, unit_cost=5)

        self.assertEqual(self.transfer(self.source, annex, 5).status_code, 201)

        # (10 x 5 + 5 x 8) / 15
        self.assertEqual(self.holding(annex), (15, Decimal("6.00")))
        self.assertEqual(self.movements_of(annex)[-1].unit_cost, 8)
        self.assertEqual(self.holding(self.source), (5, 8))

    def test_a_source_without_a_cost_leaves_the_destinations_average(self) -> None:
        unpriced = self.destination(quantity=10)
        annex = self.destination(quantity=10, unit_cost=5)

        self.assertEqual(self.transfer(unpriced, annex, 5).status_code, 201)

        self.assertEqual(self.holding(annex), (15, 5))

    def test_transfer_needs_the_same_sku_and_unit(self) -> None:
        for fields in ({"sku": "PEN-2"}, {"sku": ""}, {"unit": "box"}):
            with self.subTest(fields):
                response = self.transfer(self.source, self.destination(**fields), 1)
                self.assert_refused(response, "to_item_id")
        self.assert_nothing_moved()

    def test_items_without_an_sku_are_not_the_same_item(self) -> None:
        blank = self.destination(sku="", quantity=5)

        self.assert_refused(self.transfer(blank, self.destination(sku=""), 1), "from_item_id")

    def test_an_item_cannot_be_transferred_to_itself(self) -> None:
        self.assert_refused(self.transfer(self.source, self.source, 1), "to_item_id")
        self.assert_nothing_moved()

    def test_more_than_the_balance_moves_nothing(self) -> None:
        annex = self.destination()

        self.assert_refused(self.transfer(self.source, annex, 11), "quantity")

        self.assert_nothing_moved()
        self.assertEqual(self.movements_of(annex), [])

    def test_an_inactive_item_or_campus_takes_no_transfer_in(self) -> None:
        closed = campus(self.tenant, is_active=False)
        for fields in ({"status": StockItemStatus.INACTIVE}, {"campus": closed}):
            with self.subTest(fields):
                response = self.transfer(self.source, self.destination(**fields), 1)
                self.assert_refused(response, "to_item_id")
        self.assert_nothing_moved()

    def test_an_inactive_item_or_campus_can_be_emptied(self) -> None:
        annex = self.destination()
        closed = campus(self.tenant, is_active=False)
        for fields in ({"status": StockItemStatus.INACTIVE}, {"campus": closed}):
            with self.subTest(fields):
                item = self.destination(quantity=2, **fields)
                self.assertEqual(self.transfer(item, annex, 2).status_code, 201)
        self.assertEqual(self.stored(annex).current_quantity, 4)

    def test_a_retry_moves_the_stock_once(self) -> None:
        annex = self.destination()

        first = self.transfer(self.source, annex, 4, key="retry-1")
        second = self.transfer(self.source, annex, 4, key="retry-1")

        self.assertEqual((first.status_code, second.status_code), (201, 201), second.content)
        self.assertEqual(first.json()["data"], second.json()["data"])
        self.assertEqual(self.stored(self.source).current_quantity, 6)
        self.assertEqual(self.stored(annex).current_quantity, 4)

    def test_the_key_with_another_transfer_is_refused(self) -> None:
        annex, other = self.destination(quantity=5), self.destination()
        self.transfer(self.source, annex, 4, key="retry-1")

        attempts = {
            "quantity": lambda: self.transfer(self.source, annex, 5, key="retry-1"),
            "reason": lambda: self.transfer(self.source, annex, 4, key="retry-1", reason="New"),
            "destination": lambda: self.transfer(self.source, other, 4, key="retry-1"),
            "source": lambda: self.transfer(self.destination(quantity=5), annex, 4, key="retry-1"),
            "both items": lambda: self.transfer(
                self.destination(quantity=5), other, 4, key="retry-1"
            ),
        }
        for name, attempt in attempts.items():
            with self.subTest(name):
                response = attempt()
                self.assert_key_reused(response)
        self.assertEqual(self.stored(self.source).current_quantity, 6)
        self.assertEqual(self.stored(annex).current_quantity, 9)
        self.assertEqual(self.movements_of(other), [])

    def test_a_key_held_by_a_movement_is_refused(self) -> None:
        annex, elsewhere = self.destination(), stock_item(self.tenant, quantity=5)
        self.post(elsewhere, "issue_out", 1, request_key="retry-1")

        self.assert_key_reused(self.transfer(self.source, annex, 4, key="retry-1"))

        self.assert_nothing_moved()
        self.assertEqual(self.movements_of(annex), [])
        self.assertEqual(self.transfer(self.source, annex, 4, key="retry-2").status_code, 201)


class TransferScopeTests(TransferTestCase):
    def test_transfer_to_a_campus_out_of_scope_is_refused(self) -> None:
        annex = self.destination(quantity=5)
        grant(self.user, VIEW, CREATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        self.assert_refused(self.transfer(self.source, annex, 1), "to_item_id")
        self.assert_refused(self.transfer(annex, self.source, 1), "from_item_id")
        self.assert_nothing_moved()

        # Reaching both campuses is what was missing.
        grant(self.user, VIEW, CREATE, scope=RecordScope.CAMPUS, scope_ref=annex.campus_id)
        self.assertEqual(self.transfer(self.source, annex, 1).status_code, 201)
