"""The tree lock: what waits for a category change, and what does not (L30, L52)."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor

from django.db import connection

from apps.inventory_assets.asset_categories.services import lock_for_update
from apps.inventory_assets.models import AssetCategory
from apps.inventory_assets.tests.base import ASSET_CATEGORIES_URL
from apps.inventory_assets.tests.concurrency import (
    LOCK_WAIT_SECONDS,
    InventoryConcurrencyTestCase,
)
from apps.inventory_assets.tests.factories import AssetCategoryFactory
from core.tenancy.context import tenant_atomic


class CategoryTreeLockTests(InventoryConcurrencyTestCase):
    keys = (
        "inventory.asset-category.view",
        "inventory.asset-category.create",
        "inventory.asset-category.update",
    )

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            self.first = AssetCategoryFactory(tenant=self.tenant, name="First")
            self.second = AssetCategoryFactory(tenant=self.tenant, name="Second")

    def move_first_under_second(self) -> None:
        row = lock_for_update(self.first.pk, {"parent_id": self.second.pk})
        row.parent_id = self.second.pk
        row.save(update_fields=["parent_id", "updated_at"])

    def parent_of(self, category: AssetCategory) -> uuid.UUID | None:
        with tenant_atomic(self.tenant.id):
            return AssetCategory.objects.get(pk=category.pk).parent_id

    def test_two_moves_cannot_build_a_cycle(self) -> None:
        response = self.patch_during(
            self.move_first_under_second,
            f"{ASSET_CATEGORIES_URL}/{self.second.pk}",
            {"parent_id": str(self.first.pk)},
        )

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(self.parent_of(self.first), self.second.pk)
        self.assertIsNone(self.parent_of(self.second))

    def test_a_rename_does_not_write_back_the_old_parent(self) -> None:
        response = self.patch_during(
            self.move_first_under_second,
            f"{ASSET_CATEGORIES_URL}/{self.first.pk}",
            {"name": "Renamed"},
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.parent_of(self.first), self.second.pk)

    def test_a_subcategory_is_created_while_the_tree_is_locked(self) -> None:
        def create():
            # The foreign key is checked at the request's commit; a wait there fails in 1 s.
            with connection.cursor() as cursor:
                cursor.execute("SET lock_timeout = '1s'")
            body = {"name": "Child", "parent_id": str(self.first.pk)}
            return self.client.post(ASSET_CATEGORIES_URL, body, format="json")

        with ThreadPoolExecutor(max_workers=1) as pool, tenant_atomic(self.tenant.id):
            lock_for_update(self.first.pk, {})
            response = pool.submit(self.in_thread, create).result(timeout=LOCK_WAIT_SECONDS)

        self.assertEqual(response.status_code, 201, response.content)
        with tenant_atomic(self.tenant.id):
            self.assertTrue(AssetCategory.objects.filter(parent=self.first, name="Child").exists())
