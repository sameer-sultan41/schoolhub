"""Requests that meet an uncommitted change to the same asset (L30)."""

from __future__ import annotations

from apps.inventory_assets.models import Asset, AssetStatus
from apps.inventory_assets.tests.base import ASSETS_URL
from apps.inventory_assets.tests.concurrency import (
    CampusMoveTestCase,
    InventoryConcurrencyTestCase,
)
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


class DisposalRaceTests(InventoryConcurrencyTestCase):
    keys = ("inventory.asset.view", "inventory.asset.dispose")

    def test_the_audit_before_shows_an_edit_that_commits_first(self) -> None:
        with tenant_atomic(self.tenant.id):
            row = AssetFactory(tenant=self.tenant, campus=CampusFactory(tenant=self.tenant))

        cases = (
            ("dispose", {"outcome": "lost", "reason": "Missing"}),
            ("recover", {"reason": "Found"}),
        )
        for action, body in cases:
            with self.subTest(action):
                name = f"Renamed before {action}"

                def rename(name: str = name) -> None:
                    Asset.objects.filter(pk=row.pk).update(name=name)

                response = self.post_during(rename, f"{ASSETS_URL}/{row.pk}:{action}", body)

                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(self.audit_before(action, row)["name"], name)


class AssetCampusMoveTests(CampusMoveTestCase):
    """An asset that moves out of the caller's campus while the request waits for its lock."""

    campus_keys = (
        "inventory.asset.view",
        "inventory.asset.update",
        "inventory.asset.dispose",
    )

    def asset_at_home(self, status: str = AssetStatus.IN_STORE) -> Asset:
        with tenant_atomic(self.tenant.id):
            return AssetFactory(tenant=self.tenant, campus=self.home, status=status)

    def test_an_edit_answers_404(self) -> None:
        row = self.asset_at_home()

        response = self.patch_during(
            self.move_away(row), f"{ASSETS_URL}/{row.pk}", {"name": "Renamed"}
        )

        self.assertEqual(response.status_code, 404, response.content)
        self.assert_only_moved(row)

    def test_dispose_and_recover_answer_404(self) -> None:
        cases = (
            ("dispose", AssetStatus.IN_STORE, {"outcome": "lost", "reason": "Missing"}),
            ("recover", AssetStatus.LOST, {"reason": "Found"}),
        )
        for action, status, body in cases:
            with self.subTest(action):
                row = self.asset_at_home(status)

                response = self.post_during(
                    self.move_away(row), f"{ASSETS_URL}/{row.pk}:{action}", body
                )

                self.assertEqual(response.status_code, 404, response.content)
                self.assert_only_moved(row)
