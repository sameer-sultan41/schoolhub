"""`/asset-categories`: the tree's rules, names, audit and access."""

from __future__ import annotations

import uuid

from django.utils import timezone

from apps.inventory_assets.models import AssetCategory
from apps.inventory_assets.tests.base import ASSET_CATEGORIES_URL, InventoryAPITestCase
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    asset_category,
    authenticate,
    disable_feature,
    grant_default_role,
)
from core.tenancy.context import tenant_context


class AssetCategoryTests(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def create(self, **body):
        return self.client.post(ASSET_CATEGORIES_URL, body, format="json")

    def patch(self, row: AssetCategory, **body):
        return self.client.patch(f"{ASSET_CATEGORIES_URL}/{row.pk}", body, format="json")

    def test_a_subcategory_is_created_and_audited(self) -> None:
        root = asset_category(self.tenant)

        response = self.create(name="Laptops", parent_id=str(root.pk), depreciation_rate="33.33")

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        self.assertEqual(
            (data["name"], data["parent_id"], data["depreciation_rate"]),
            ("Laptops", str(root.pk), "33.33"),
        )
        with tenant_context(self.tenant.id):
            row = AssetCategory.objects.get(pk=data["id"])
        self.assertEqual((row.created_by, row.updated_by), (self.user.pk, self.user.pk))
        self.assertEqual(self.audit_entry("create", row).after["parent_id"], str(root.pk))

    def test_a_move_is_audited_and_null_makes_a_root(self) -> None:
        root = asset_category(self.tenant)
        child = asset_category(self.tenant, parent=root)

        response = self.patch(child, parent_id=None)

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_context(self.tenant.id):
            child.refresh_from_db()
        self.assertEqual((child.parent_id, child.updated_by), (None, self.user.pk))
        entry = self.audit_entry("update", child)
        self.assertEqual(
            (entry.before["parent_id"], entry.after["parent_id"]), (str(root.pk), None)
        )

    def test_a_rename_keeps_the_parent(self) -> None:
        root = asset_category(self.tenant)
        child = asset_category(self.tenant, parent=root)

        response = self.patch(child, name="Renamed")

        self.assertEqual(response.json()["data"]["parent_id"], str(root.pk))

    def test_category_cannot_be_its_own_ancestor(self) -> None:
        root = asset_category(self.tenant)
        child = asset_category(self.tenant, parent=root)
        grandchild = asset_category(self.tenant, parent=child)
        for name, parent in (("itself", root), ("child", child), ("grandchild", grandchild)):
            with self.subTest(name):
                self.assert_refused(self.patch(root, parent_id=str(parent.pk)), "parent_id")

        # Upwards is no cycle: a grandchild may move under the root.
        moved = self.patch(grandchild, parent_id=str(root.pk))
        self.assertEqual(moved.status_code, 200, moved.content)

    def test_the_parent_must_be_a_live_category(self) -> None:
        row = asset_category(self.tenant)
        cases = {
            "deleted": asset_category(self.tenant, deleted_at=timezone.now()).pk,
            "unknown": uuid.uuid4(),
        }
        for name, parent_id in cases.items():
            with self.subTest(name):
                self.assert_refused(self.create(name="New", parent_id=str(parent_id)), "parent_id")
                self.assert_refused(self.patch(row, parent_id=str(parent_id)), "parent_id")

    def test_root_category_names_are_unique(self) -> None:
        asset_category(self.tenant, name="Furniture")

        self.assert_refused(self.create(name="FURNITURE"), "name")
        self.assertEqual(self.create(name="Electronics").status_code, 201)

    def test_a_name_is_unique_under_one_parent_only(self) -> None:
        first = asset_category(self.tenant, name="First")
        second = asset_category(self.tenant, name="Second")
        asset_category(self.tenant, name="Chairs", parent=first)
        elsewhere = asset_category(self.tenant, name="chairs", parent=second)

        self.assert_refused(self.create(name="CHAIRS", parent_id=str(first.pk)), "name")
        self.assert_refused(self.patch(elsewhere, parent_id=str(first.pk)), "name")
        self.assertEqual(self.create(name="Chairs").status_code, 201)

    def test_a_name_is_free_when_its_holder_is_deleted_or_in_another_school(self) -> None:
        asset_category(self.tenant, name="Furniture", deleted_at=timezone.now())
        asset_category(TenantFactory(), name="Furniture")

        response = self.create(name="Furniture")

        self.assertEqual(response.status_code, 201, response.content)

    def test_the_depreciation_rate_is_a_percentage(self) -> None:
        for rate in ("-0.01", "100.01"):
            with self.subTest(rate):
                response = self.create(name="Vans", depreciation_rate=rate)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"depreciation_rate"})
        for rate in ("0.00", "100.00"):
            with self.subTest(rate):
                response = self.create(name=f"At {rate}", depreciation_rate=rate)
                self.assertEqual(response.status_code, 201, response.content)

    def test_the_list_searches_by_name(self) -> None:
        asset_category(self.tenant, name="Furniture")
        asset_category(self.tenant, name="Laptops")

        response = self.client.get(ASSET_CATEGORIES_URL, {"search": "lap"})

        self.assertEqual(self.names(response), ["Laptops"])

    def test_categories_of_one_name_page_in_a_fixed_order(self) -> None:
        first = asset_category(self.tenant, name="A")
        second = asset_category(self.tenant, name="B")
        tied = [asset_category(self.tenant, name="Z", parent=row).pk for row in (first, second)]

        pages = [
            self.client.get(ASSET_CATEGORIES_URL, {"page_size": 1, "page": page}).json()["data"]
            for page in (3, 4)
        ]

        self.assertEqual([row["id"] for (row,) in pages], sorted(str(pk) for pk in tied))

    def test_there_is_no_delete(self) -> None:
        row = asset_category(self.tenant)

        response = self.client.delete(f"{ASSET_CATEGORIES_URL}/{row.pk}")

        self.assertEqual(response.status_code, 405)


class AssetCategoryAccessTests(InventoryAPITestCase):
    def test_each_method_needs_its_own_key(self) -> None:
        url = ASSET_CATEGORIES_URL
        detail = f"{url}/{asset_category(self.tenant).pk}"
        self.assertEqual(self.client.get(url).status_code, 403)

        self.allow("inventory.asset-category.view")
        self.assertEqual(self.client.get(url).status_code, 200)
        body = {"name": "New"}
        self.assertEqual(self.client.post(url, body, format="json").status_code, 403)
        self.assertEqual(self.client.patch(detail, body, format="json").status_code, 403)

        self.allow("inventory.asset-category.create")
        self.assertEqual(self.client.post(url, body, format="json").status_code, 201)
        self.assertEqual(self.client.patch(detail, body, format="json").status_code, 403)

        self.allow("inventory.asset-category.update")
        renamed = self.client.patch(detail, {"name": "Newer"}, format="json")
        self.assertEqual(renamed.status_code, 200, renamed.content)

    def test_the_default_roles(self) -> None:
        cases = (
            ("school_admin", 200, 201),
            ("store_keeper", 200, 201),
            ("it_admin", 200, 403),
            ("librarian", 403, 403),
        )
        for slug, read_status, create_status in cases:
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, slug)
                authenticate(self.client, user)

                created = self.client.post(
                    ASSET_CATEGORIES_URL, {"name": f"By {slug}"}, format="json"
                )

                self.assertEqual(created.status_code, create_status, created.content)
                self.assertEqual(self.client.get(ASSET_CATEGORIES_URL).status_code, read_status)

    def test_a_school_without_the_module_is_refused(self) -> None:
        self.allow_everything()
        disable_feature(self.tenant, "module.inventory")

        response = self.client.get(ASSET_CATEGORIES_URL)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")
