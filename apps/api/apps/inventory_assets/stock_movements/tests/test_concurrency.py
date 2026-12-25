"""Stock requests that meet an uncommitted movement on another connection (L30)."""

from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.inventory_assets.models import StockItem, StockMovement
from apps.inventory_assets.services import post_movement, transfer_stock
from apps.inventory_assets.tests.base import (
    STOCK_ITEMS_URL,
    STOCK_MOVEMENTS_URL,
    STOCK_TRANSFER_URL,
)
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import stock_item
from core.tenancy.context import tenant_atomic


class StockRaceTests(InventoryConcurrencyTestCase):
    keys = (
        "inventory.stock-item.view",
        "inventory.stock-item.update",
        "inventory.stock-movement.view",
        "inventory.stock-movement.create",
    )

    def make(self, **fields) -> StockItem:
        with tenant_atomic(self.tenant.id):
            return stock_item(self.tenant, **fields)

    def issue(self, item: StockItem, quantity: int, **fields) -> StockMovement:
        """On this connection, in the caller's open transaction."""
        return post_movement(
            item_id=item.pk,
            movement_type="issue_out",
            quantity=Decimal(quantity),
            actor_id=self.user.pk,
            **fields,
        )

    def issue_body(self, item: StockItem, quantity: int) -> dict:
        return {
            "stock_item_id": str(item.pk),
            "movement_type": "issue_out",
            "quantity": str(quantity),
        }

    def balance(self, item: StockItem) -> Decimal:
        with tenant_atomic(self.tenant.id):
            return StockItem.objects.get(pk=item.pk).current_quantity

    def issues(self) -> list[StockMovement]:
        """Oldest first."""
        with tenant_atomic(self.tenant.id):
            rows = StockMovement.objects.filter(movement_type="issue_out")
            return list(rows.order_by("moved_at"))

    def test_two_concurrent_issues_cannot_overdraw(self) -> None:
        item = self.make(quantity=10)

        response = self.post_during(
            lambda: self.issue(item, 6),
            STOCK_MOVEMENTS_URL,
            self.issue_body(item, 6),
            HTTP_IDEMPOTENCY_KEY="second",
        )

        self.assertEqual(response.status_code, 422, response.content)
        (detail,) = response.json()["error"]["details"]
        self.assertEqual(detail["field"], "quantity")
        self.assertEqual(self.balance(item), 4)
        self.assertEqual(len(self.issues()), 1)

    def test_same_key_on_two_connections_writes_one_movement(self) -> None:
        item = self.make(quantity=10)

        response = self.post_during(
            lambda: self.issue(item, 4, request_key="retry-1"),
            STOCK_MOVEMENTS_URL,
            self.issue_body(item, 4),
            HTTP_IDEMPOTENCY_KEY="retry-1",
        )

        self.assertEqual(response.status_code, 201, response.content)
        (movement,) = self.issues()
        self.assertEqual(response.json()["data"]["id"], str(movement.pk))
        self.assertEqual(self.balance(item), 6)

    def test_same_key_on_two_connections_transfers_once(self) -> None:
        source, annex = self.make(sku="PEN", quantity=10), self.make(sku="PEN")

        response = self.post_during(
            lambda: transfer_stock(
                from_item_id=source.pk,
                to_item_id=annex.pk,
                quantity=Decimal(4),
                actor_id=self.user.pk,
                request_key="retry-1",
            ),
            STOCK_TRANSFER_URL,
            {"from_item_id": str(source.pk), "to_item_id": str(annex.pk), "quantity": "4"},
            HTTP_IDEMPOTENCY_KEY="retry-1",
        )

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual((self.balance(source), self.balance(annex)), (6, 4))

    def test_the_ledger_follows_the_order_of_the_locks(self) -> None:
        item = self.make(quantity=10)

        # The request starts between the two issues, and posts after both.
        response = self.post_during(
            lambda: self.issue(item, 1),
            STOCK_MOVEMENTS_URL,
            self.issue_body(item, 2),
            then=lambda: self.issue(item, 3),
            HTTP_IDEMPOTENCY_KEY="waited",
        )

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual([row.balance_after for row in self.issues()], [9, 6, 4])

    def test_a_transfer_locks_its_items_in_id_order(self) -> None:
        low, high = sorted(uuid.uuid4() for _ in range(2))
        # Created first, so an unordered scan would lock the higher id first.
        source = self.make(id=high, sku="PEN", quantity=10)
        annex = self.make(id=low, sku="PEN", quantity=10)

        # The transfer waits for the lower id; it must not already hold the higher one.
        response = self.post_during(
            lambda: self.issue(annex, 1),
            STOCK_TRANSFER_URL,
            {"from_item_id": str(source.pk), "to_item_id": str(annex.pk), "quantity": "2"},
            then=lambda: self.issue(source, 1),
            HTTP_IDEMPOTENCY_KEY="transfer",
        )

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual((self.balance(source), self.balance(annex)), (7, 11))

        # The rows may come back in id order by chance, so the query must ask for it.
        with tenant_atomic(self.tenant.id), CaptureQueriesContext(connection) as queries:
            transfer_stock(
                from_item_id=source.pk,
                to_item_id=annex.pk,
                quantity=Decimal(1),
                actor_id=self.user.pk,
            )
        lock = next(q["sql"] for q in queries if "FOR NO KEY UPDATE" in q["sql"])
        self.assertIn('ORDER BY "stock_items"."id"', lock)

    def test_an_edit_keeps_the_balance_a_movement_wrote_meanwhile(self) -> None:
        item = self.make(quantity=10)

        response = self.patch_during(
            lambda: self.issue(item, 6), f"{STOCK_ITEMS_URL}/{item.pk}", {"name": "Renamed"}
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["current_quantity"], "4.00")
        self.assertEqual(self.balance(item), 4)

    def test_the_unit_cannot_change_while_the_first_movement_is_posted(self) -> None:
        item = self.make()

        def receive_first() -> None:
            post_movement(
                item_id=item.pk,
                movement_type="purchase_in",
                quantity=Decimal(1),
                unit_price=Decimal(1),
                actor_id=self.user.pk,
            )

        response = self.patch_during(receive_first, f"{STOCK_ITEMS_URL}/{item.pk}", {"unit": "box"})

        self.assertEqual(response.status_code, 422, response.content)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(StockItem.objects.get(pk=item.pk).unit, "pcs")
