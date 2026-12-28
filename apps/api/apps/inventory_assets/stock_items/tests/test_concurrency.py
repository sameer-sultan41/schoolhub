"""Unit edits that meet an uncommitted quantity on another connection (L30)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from decimal import Decimal

from apps.inventory_assets.models import StockAudit, StockItem
from apps.inventory_assets.services import request_adjustment
from apps.inventory_assets.stock_audits.services import (
    CountLine,
    close_audit,
    enter_counts,
    lock_audit,
)
from apps.inventory_assets.stock_items.services import (
    UNIT_ADJUSTED,
    UNIT_COUNTED,
    UNIT_REQUESTED,
)
from apps.inventory_assets.stock_requests.services import Line, submit_request
from apps.inventory_assets.tests.base import STOCK_ITEMS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import campus, staff_member, stock_audit, stock_item
from core.tenancy.context import tenant_atomic


class UnitEditRaceTests(InventoryConcurrencyTestCase):
    """The item has no stock and no movement, so only the other change can fix its unit."""

    keys = (
        "inventory.stock-item.view",
        "inventory.stock-item.update",
        # Someone other than the requester has to be able to approve an adjustment.
        "inventory.stock-adjustment.approve",
        "inventory.stock-request.create",
    )

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            self.place = campus(self.tenant)
            staff_member(self.tenant, campus=self.place, user_id=self.user.pk)
            self.item = stock_item(self.tenant, campus=self.place)

    def assert_unit_kept(self, change: Callable[[], None], refusal: str) -> None:
        """An edit that waited for ``change`` is refused because of it."""
        response = self.patch_during(change, f"{STOCK_ITEMS_URL}/{self.item.pk}", {"unit": "box"})

        self.assert_says(response, "unit", refusal)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(StockItem.objects.get(pk=self.item.pk).unit, "pcs")

    def audit(self, counted: int | None) -> StockAudit:
        with tenant_atomic(self.tenant.id):
            return stock_audit(self.tenant, lines=[(self.item, counted)])

    def test_a_unit_edit_waits_for_a_new_request(self) -> None:
        def submit() -> None:
            lines = [Line(self.item.pk, Decimal(10))]
            submit_request(user=self.user, campus_id=self.place.pk, lines=lines)

        self.assert_unit_kept(submit, UNIT_REQUESTED)

    def test_a_unit_edit_waits_for_a_new_adjustment(self) -> None:
        def request() -> None:
            request_adjustment(
                tenant_id=self.tenant.pk,
                item_id=self.item.pk,
                kind="adjustment",
                quantity_delta=Decimal(10),
                reason="Counted again",
                requested_by=uuid.uuid4(),
            )

        self.assert_unit_kept(request, UNIT_ADJUSTED)

    def test_a_unit_edit_waits_for_a_count(self) -> None:
        row = self.audit(None)

        def count() -> None:
            locked = lock_audit(StockAudit.objects.all(), row.pk)
            line = CountLine(self.item.pk, Decimal(8))
            enter_counts(locked, lines=[line], actor_id=uuid.uuid4())

        self.assert_unit_kept(count, UNIT_COUNTED)

    def test_a_unit_edit_waits_for_a_close_that_requests_an_adjustment(self) -> None:
        row = self.audit(8)

        def close() -> None:
            close_audit(lock_audit(StockAudit.objects.all(), row.pk), actor_id=uuid.uuid4())

        self.assert_unit_kept(close, UNIT_ADJUSTED)
