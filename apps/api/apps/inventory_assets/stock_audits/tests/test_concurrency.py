"""Stock audits on two connections: starts, counts and closes that overlap."""

from __future__ import annotations

import uuid
from decimal import Decimal

from apps.inventory_assets.models import StockAdjustment, StockAudit, StockMovementType
from apps.inventory_assets.stock_adjustments.services import DECIDE_KEY
from apps.inventory_assets.stock_audits.services import (
    CREATE_KEY,
    ITEMS_BEING_COUNTED,
    UPDATE_KEY,
    VIEW_KEY,
    CountLine,
    close_audit,
    enter_counts,
    lock_audit,
    start_audit,
)
from apps.inventory_assets.stock_movements.services import post_movement
from apps.inventory_assets.tests.base import STOCK_AUDITS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset_category,
    campus,
    grant,
    stock_audit,
    stock_item,
)
from core.tenancy.context import tenant_atomic


class StockAuditConcurrencyTests(InventoryConcurrencyTestCase):
    """An open audit of 10 pens, of which 8 were counted."""

    keys = (VIEW_KEY, CREATE_KEY, UPDATE_KEY)

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            grant(UserFactory(tenant=self.tenant), DECIDE_KEY)  # Or no difference can be closed.
            self.pens = stock_item(self.tenant, campus=campus(self.tenant), quantity=10)
            self.row = stock_audit(self.tenant, lines=[(self.pens, 8)])
        self.url = f"{STOCK_AUDITS_URL}/{self.row.pk}"

    def locked(self) -> StockAudit:
        return lock_audit(StockAudit.objects.all(), self.row.pk)

    def close(self) -> None:
        close_audit(self.locked(), actor_id=uuid.uuid4())

    def count(self, quantity: int) -> None:
        line = CountLine(self.pens.pk, Decimal(quantity))
        enter_counts(self.locked(), lines=[line], actor_id=uuid.uuid4())

    def count_during(self, change, quantity: int):
        line = {"stock_item_id": str(self.pens.pk), "counted_quantity": str(quantity)}
        return self.patch_during(change, f"{self.url}/items", {"items": [line]})

    def assert_line(self, *, expected: int, counted: int) -> None:
        with tenant_atomic(self.tenant.id):
            line = self.row.items.get()
        self.assertEqual((line.expected_quantity, line.counted_quantity), (expected, counted))

    def differences(self) -> list[Decimal]:
        """Of the adjustments the audit raised."""
        with tenant_atomic(self.tenant.id):
            raised = StockAdjustment.objects.filter(stock_audit=self.row)
            return list(raised.values_list("quantity_delta", flat=True))

    def test_two_overlapping_starts_create_one_audit(self) -> None:
        with tenant_atomic(self.tenant.id):
            paper = asset_category(self.tenant)
            place = campus(self.tenant)
            stock_item(self.tenant, campus=place, asset_category=paper, quantity=1)

        response = self.post_during(
            lambda: start_audit(user=self.user, tenant_id=self.tenant.pk, campus_id=place.pk),
            STOCK_AUDITS_URL,
            {"campus_id": str(place.pk), "asset_category_id": str(paper.pk)},
        )

        self.assert_says(response, "campus_id", ITEMS_BEING_COUNTED)
        with tenant_atomic(self.tenant.id):
            stored = StockAudit.objects.get(campus=place)
        self.assertIsNone(stored.asset_category_id)

    def test_a_count_waiting_for_a_close_is_refused(self) -> None:
        response = self.count_during(self.close, 6)

        self.assert_says(response, "status", "This audit is already closed.")
        self.assert_line(expected=10, counted=8)
        self.assertEqual(self.differences(), [-2])

    def test_a_close_waiting_for_a_count_includes_it(self) -> None:
        response = self.post_during(lambda: self.count(6), f"{self.url}:close", {})

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.differences(), [-4])

    def test_two_closes_raise_one_set_of_adjustments(self) -> None:
        response = self.post_during(self.close, f"{self.url}:close", {})

        self.assert_says(response, "status", "This audit is already closed.")
        self.assertEqual(self.differences(), [-2])

    def test_a_count_waiting_for_an_issue_expects_the_balance_after_it(self) -> None:
        def issue() -> None:
            post_movement(
                item_id=self.pens.pk,
                movement_type=StockMovementType.ISSUE_OUT,
                quantity=Decimal(3),
                actor_id=uuid.uuid4(),
            )

        response = self.count_during(issue, 7)

        self.assertEqual(response.status_code, 200, response.content)
        self.assert_line(expected=7, counted=7)
