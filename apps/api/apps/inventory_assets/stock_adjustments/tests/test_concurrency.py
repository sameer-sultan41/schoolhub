"""Decisions that meet an uncommitted decision on another connection (L30)."""

from __future__ import annotations

import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.inventory_assets.models import StockAdjustment, StockMovement
from apps.inventory_assets.stock_adjustments.services import approve_adjustment, lock_adjustment
from apps.inventory_assets.tests.base import STOCK_ADJUSTMENTS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import stock_adjustment
from core.tenancy.context import tenant_atomic


class ApprovalRaceTests(InventoryConcurrencyTestCase):
    keys = ("inventory.stock-adjustment.view", "inventory.stock-adjustment.approve")

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            self.row = stock_adjustment(self.tenant)

    def approve_as_someone_else(self) -> None:
        """On this connection, in the caller's open transaction."""
        rows = StockAdjustment.objects.select_related("stock_item")
        approve_adjustment(lock_adjustment(rows, self.row.pk), actor_id=uuid.uuid4())

    def test_two_approvers_at_once_post_one_movement(self) -> None:
        response = self.post_during(
            self.approve_as_someone_else, f"{STOCK_ADJUSTMENTS_URL}/{self.row.pk}:approve", {}
        )

        self.assertEqual(response.status_code, 422, response.content)
        (detail,) = response.json()["error"]["details"]
        self.assertEqual(detail["field"], "status")
        with tenant_atomic(self.tenant.id):
            posted = StockMovement.objects.filter(reference=str(self.row.pk))
            self.assertEqual([movement.balance_after for movement in posted], [7])

    def test_an_approval_locks_the_adjustment_before_its_item(self) -> None:
        with tenant_atomic(self.tenant.id), CaptureQueriesContext(connection) as queries:
            self.approve_as_someone_else()

        locks = [q["sql"] for q in queries if "FOR NO KEY UPDATE" in q["sql"]]
        tables = [sql.split(" FROM ")[1].split()[0] for sql in locks]
        self.assertEqual(tables, ['"stock_adjustments"', '"stock_items"'])
