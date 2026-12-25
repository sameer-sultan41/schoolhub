"""Asset tags: given, or allocated from the school's pattern."""

from __future__ import annotations

from unittest import mock

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.assets import services
from apps.inventory_assets.assets.services import allocate_asset_tags
from apps.inventory_assets.tests.base import ASSETS_URL, AssetTestCase
from apps.inventory_assets.tests.factories import (
    AssetFactory,
    TenantFactory,
    asset,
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

    def test_allocation_skips_a_number_taken_in_lowercase(self) -> None:
        asset(self.tenant, asset_tag="ast-00001")

        self.assertEqual(self.allocate(2), ["AST-00002", "AST-00003"])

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


class AssetTagTests(AssetTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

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

    def test_letter_case_does_not_make_a_tag_different(self) -> None:
        asset(self.tenant, asset_tag="AST-1")
        other = asset(self.tenant, asset_tag="OLD-8")
        detail = f"{ASSETS_URL}/{other.pk}"

        self.assert_refused(self.create(asset_tag="ast-1"), "asset_tag")
        self.assert_refused(
            self.client.patch(detail, {"asset_tag": "ast-1"}, format="json"), "asset_tag"
        )
        # The row's own tag may change its case, and is kept as typed.
        renamed = self.client.patch(detail, {"asset_tag": "old-8"}, format="json")
        self.assertEqual(renamed.status_code, 200, renamed.content)
        self.assertEqual(self.stored(other).asset_tag, "old-8")

    def test_a_lost_race_for_an_allocated_tag_asks_for_a_retry(self) -> None:
        def allocate_then_lose(**kwargs) -> list[str]:
            tags = allocate_asset_tags(**kwargs)
            AssetFactory(tenant=self.tenant, campus=self.campus, asset_tag=tags[0])
            return tags

        with mock.patch.object(services, "allocate_asset_tags", side_effect=allocate_then_lose):
            lost = self.create()
        typed = self.create(asset_tag=asset(self.tenant).asset_tag)

        for response, message in (
            (lost, "The next tag was just taken by another asset. Try again."),
            (typed, "An asset with this tag already exists."),
        ):
            with self.subTest(message):
                self.assert_refused(response, "asset_tag")
                self.assertEqual(response.json()["error"]["details"][0]["issue"], message)

    def test_a_tag_cannot_be_blanked(self) -> None:
        row = asset(self.tenant, asset_tag="OLD-7")

        response = self.client.patch(f"{ASSETS_URL}/{row.pk}", {"asset_tag": ""}, format="json")

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.field_errors(response), {"asset_tag"})
