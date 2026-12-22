"""Asset tags: given, or allocated from the school's pattern."""

from __future__ import annotations

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.assets.services import allocate_asset_tags
from apps.inventory_assets.tests.base import ASSETS_URL, InventoryAPITestCase
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    asset,
    campus,
    configure_inventory,
)
from core.tenancy.context import tenant_context


class AllocateAssetTagsTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def allocate(self, count: int) -> list[str]:
        with tenant_context(self.tenant.id):
            return allocate_asset_tags(tenant_id=self.tenant.id, count=count)

    def test_allocated_tag_skips_one_taken_by_import(self) -> None:
        asset(self.tenant, asset_tag="AST-00002")
        asset(self.tenant, asset_tag="AST-00003", deleted_at=timezone.now())
        asset(TenantFactory(), asset_tag="AST-00001")

        self.assertEqual(self.allocate(3), ["AST-00001", "AST-00004", "AST-00005"])

    def test_a_later_allocation_repeats_no_tag(self) -> None:
        asset(self.tenant, asset_tag="AST-00001")

        tags = [*self.allocate(2), *self.allocate(2)]

        self.assertEqual(len(set(tags)), 4)
        self.assertNotIn("AST-00001", tags)

    def test_a_yearly_pattern_skips_taken_tags(self) -> None:
        configure_inventory(self.tenant, asset_tag_pattern="A-{year}-{seq:03d}")
        year = self.tenant.local_date().year
        asset(self.tenant, asset_tag=f"A-{year}-001")
        asset(self.tenant, asset_tag=f"A-{year - 1}-002")

        self.assertEqual(self.allocate(2), [f"A-{year}-002", f"A-{year}-003"])

    def test_a_long_run_of_taken_tags_is_not_checked_one_by_one(self) -> None:
        for number in range(1, 41):
            asset(self.tenant, asset_tag=f"AST-{number:05d}")

        with CaptureQueriesContext(connection) as queries:
            tags = self.allocate(1)

        self.assertEqual(tags, ["AST-00041"])
        checks = [query for query in queries if 'FROM "assets"' in query["sql"]]
        self.assertLessEqual(len(checks), 6)


class AssetTagTests(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.campus = campus(self.tenant)

    def create(self, **body):
        body = {"name": "Projector", "campus_id": str(self.campus.pk)} | body
        return self.client.post(ASSETS_URL, body, format="json")

    def test_tag_is_allocated_when_blank_and_kept_when_given(self) -> None:
        cases = (
            ({}, "AST-00001"),
            ({"asset_tag": ""}, "AST-00002"),
            ({"asset_tag": "OLD-7"}, "OLD-7"),
        )
        for body, expected in cases:
            with self.subTest(body):
                response = self.create(**body)
                self.assertEqual(response.status_code, 201, response.content)
                self.assertEqual(response.json()["data"]["asset_tag"], expected)

    def test_a_tag_already_used_is_refused(self) -> None:
        asset(self.tenant, asset_tag="OLD-7")
        other = asset(self.tenant, asset_tag="OLD-8")

        self.assert_refused(self.create(asset_tag="OLD-7"), "asset_tag")
        detail = f"{ASSETS_URL}/{other.pk}"
        self.assert_refused(
            self.client.patch(detail, {"asset_tag": "OLD-7"}, format="json"), "asset_tag"
        )
        corrected = self.client.patch(detail, {"asset_tag": "OLD-9"}, format="json")
        self.assertEqual(corrected.status_code, 200, corrected.content)

    def test_a_tag_cannot_be_blanked(self) -> None:
        row = asset(self.tenant, asset_tag="OLD-7")

        response = self.client.patch(f"{ASSETS_URL}/{row.pk}", {"asset_tag": ""}, format="json")

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.field_errors(response), {"asset_tag"})
