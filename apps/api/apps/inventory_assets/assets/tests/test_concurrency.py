"""An edit that meets an uncommitted change to the same asset (L30)."""

from __future__ import annotations

from apps.inventory_assets.models import Asset, AssetStatus
from apps.inventory_assets.tests.base import ASSETS_URL
from apps.inventory_assets.tests.concurrency import InventoryConcurrencyTestCase
from apps.inventory_assets.tests.factories import AssetFactory, CampusFactory
from core.tenancy.context import tenant_atomic


class AssetMoveTests(InventoryConcurrencyTestCase):
    keys = ("inventory.asset.view", "inventory.asset.update")

    def test_a_move_is_judged_on_the_status_a_concurrent_change_commits(self) -> None:
        with tenant_atomic(self.tenant.id):
            home, target = CampusFactory.create_batch(2, tenant=self.tenant)
            row = AssetFactory(tenant=self.tenant, campus=home)

        def assign() -> None:
            Asset.objects.filter(pk=row.pk).update(status=AssetStatus.ASSIGNED)

        response = self.patch_during(
            assign, f"{ASSETS_URL}/{row.pk}", {"campus_id": str(target.pk)}
        )

        self.assertEqual(response.status_code, 422, response.content)
        with tenant_atomic(self.tenant.id):
            row.refresh_from_db()
        self.assertEqual((row.status, row.campus_id), (AssetStatus.ASSIGNED, home.pk))
