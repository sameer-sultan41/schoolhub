"""Maintenance requests that meet an uncommitted change on another connection (L30)."""

from __future__ import annotations

import uuid
from decimal import Decimal

from apps.fees_finance.models import Expense
from apps.inventory_assets.asset_maintenance.services import (
    complete_maintenance,
    lock_maintenance,
    post_expense,
)
from apps.inventory_assets.assets.disposal import dispose_asset
from apps.inventory_assets.assets.services import lock_asset
from apps.inventory_assets.models import (
    Asset,
    AssetMaintenance,
    AssetStatus,
    DisposalOutcome,
)
from apps.inventory_assets.tests.base import ASSET_MAINTENANCE_URL
from apps.inventory_assets.tests.concurrency import (
    CampusMoveTestCase,
    InventoryConcurrencyTestCase,
)
from apps.inventory_assets.tests.factories import (
    asset,
    enable_feature,
    expense_category,
    finished_repair,
    maintenance,
    repair_in_progress,
)
from core.tenancy.context import tenant_atomic

VIEW, CREATE, UPDATE = (f"inventory.maintenance.{name}" for name in ("view", "create", "update"))


class MaintenanceRaceTests(InventoryConcurrencyTestCase):
    keys = (VIEW, CREATE, UPDATE)

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.fees_finance")
            self.category = expense_category(self.tenant)

    def make(self, factory, **fields) -> AssetMaintenance:
        with tenant_atomic(self.tenant.id):
            return factory(self.tenant, **fields)

    def locked(self, record: AssetMaintenance) -> AssetMaintenance:
        return lock_maintenance(AssetMaintenance.objects.all(), record.pk)

    def url(self, record: AssetMaintenance, action: str) -> str:
        return f"{ASSET_MAINTENANCE_URL}/{record.pk}:{action}"

    def expense_ids(self) -> list:
        with tenant_atomic(self.tenant.id):
            return list(Expense.objects.values_list("pk", flat=True))

    def test_complete_with_cost_creates_one_expense_in_parallel(self) -> None:
        record = self.make(repair_in_progress, expense_category=self.category)

        def complete_first() -> None:
            complete_maintenance(
                self.locked(record), changes={"cost": Decimal("10.00")}, actor_id=uuid.uuid4()
            )

        response = self.post_during(complete_first, self.url(record, "complete"), {"cost": "10.00"})

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(response.json()["error"]["details"][0]["field"], "status")
        self.assertEqual(len(self.expense_ids()), 1)

    def test_two_posts_at_once_record_one_expense(self) -> None:
        record = self.make(finished_repair, expense_category=self.category, cost="10.00")

        response = self.post_during(
            lambda: post_expense(self.locked(record), actor_id=uuid.uuid4()),
            self.url(record, "post-expense"),
            {},
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([response.json()["data"]["expense_id"]], [*map(str, self.expense_ids())])

    def test_an_edit_waits_for_a_completion_that_sends_the_cost(self) -> None:
        record = self.make(repair_in_progress, expense_category=self.category)

        def complete_first() -> None:
            complete_maintenance(
                self.locked(record), changes={"cost": Decimal("10.00")}, actor_id=uuid.uuid4()
            )

        response = self.patch_during(
            complete_first, f"{ASSET_MAINTENANCE_URL}/{record.pk}", {"cost": "99.00"}
        )

        self.assertEqual(response.status_code, 422, response.content)
        with tenant_atomic(self.tenant.id):
            record.refresh_from_db()
        self.assertEqual((record.status, record.cost), ("completed", Decimal("10.00")))

    def test_the_last_of_two_repairs_ending_at_once_frees_the_asset(self) -> None:
        row = self.make(asset, status=AssetStatus.UNDER_MAINTENANCE)
        first, second = (self.make(repair_in_progress, asset=row) for _ in range(2))

        response = self.post_during(
            lambda: complete_maintenance(self.locked(first), changes={}, actor_id=uuid.uuid4()),
            self.url(second, "complete"),
            {},
        )

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_atomic(self.tenant.id):
            row.refresh_from_db()
        self.assertEqual(row.status, AssetStatus.IN_STORE)

    def test_scheduling_waits_for_a_disposal(self) -> None:
        row = self.make(asset)

        def dispose() -> None:
            dispose_asset(
                asset=lock_asset(Asset.objects.all(), row.pk),
                outcome=DisposalOutcome.DISPOSED,
                reason="Broken",
                actor_id=uuid.uuid4(),
            )

        body = {"asset_id": str(row.pk), "maintenance_type": "repair"}
        response = self.post_during(dispose, ASSET_MAINTENANCE_URL, body)

        self.assertEqual(response.status_code, 422, response.content)
        with tenant_atomic(self.tenant.id):
            self.assertFalse(AssetMaintenance.objects.exists())

    def test_the_audit_entry_shows_the_state_the_action_met(self) -> None:
        row = self.make(asset, status=AssetStatus.UNDER_MAINTENANCE)
        first = self.make(repair_in_progress, asset=row)
        second = self.make(maintenance, asset=row)

        response = self.post_during(
            lambda: complete_maintenance(self.locked(first), changes={}, actor_id=uuid.uuid4()),
            self.url(second, "start"),
            {},
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.audit_before("start", row)["status"], AssetStatus.IN_STORE)


class MaintenanceCampusMoveTests(CampusMoveTestCase):
    campus_keys = (VIEW, CREATE, UPDATE)

    def test_a_record_whose_asset_moved_away_is_404(self) -> None:
        with tenant_atomic(self.tenant.id):
            row = asset(self.tenant, campus=self.home)
            record = maintenance(self.tenant, asset=row)

        response = self.post_during(
            self.move_away(row), f"{ASSET_MAINTENANCE_URL}/{record.pk}:start", {}
        )

        self.assertEqual(response.status_code, 404, response.content)
        self.assert_only_moved(row)
