"""Tenant isolation for every inventory-assets endpoint.

The caller holds every key in the module, so a denial can only come from tenant scoping.
`/inventory/settings` names no record in its path, so there is no 404 to assert: the other
school's settings must be neither read nor written, and its rows must be refused as references.
`resolve_supplier` and `supplier_summaries` are covered in `test_services.py`.
"""

from __future__ import annotations

from apps.inventory_assets.tests.base import (
    ASSET_CATEGORIES_URL,
    SETTINGS_URL,
    SUPPLIERS_URL,
    InventoryAPITestCase,
)
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    asset_category,
    configure_inventory,
    expense_category,
    supplier,
)
from core.rbac.models import Role
from core.tenancy.context import tenant_context


class SettingsCrossTenantTests(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        configure_inventory(self.other, asset_tag_pattern="OTHER-{seq}")

    def test_the_other_schools_settings_are_not_read(self) -> None:
        configure_inventory(self.tenant, asset_tag_pattern="MINE-{seq}")

        response = self.client.get(SETTINGS_URL)

        self.assertEqual(response.json()["data"]["asset_tag_pattern"], "MINE-{seq}")

    def test_a_write_leaves_the_other_school_unchanged(self) -> None:
        response = self.patch_settings(asset_tag_pattern="MINE-{seq}")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.stored_settings(), {"asset_tag_pattern": "MINE-{seq}"})
        self.assertEqual(self.stored_settings(self.other), {"asset_tag_pattern": "OTHER-{seq}"})

    def test_the_other_schools_custom_role_cannot_be_named(self) -> None:
        mine = Role.objects.create(tenant=self.tenant, slug="buyer", name="Buyer")
        theirs = Role.objects.create(tenant=self.other, slug="buyer", name="Buyer")

        accepted = self.patch_settings(
            po_approval_tiers=[{"up_to": None, "role_ids": [str(mine.pk)]}]
        )
        refused = self.patch_settings(
            po_approval_tiers=[{"up_to": None, "role_ids": [str(mine.pk), str(theirs.pk)]}]
        )

        self.assertEqual(accepted.status_code, 200, accepted.content)
        self.assert_refused(refused, "po_approval_tiers[0].role_ids")

    def test_the_other_schools_expense_category_cannot_be_named(self) -> None:
        mine = expense_category(self.tenant)
        theirs = expense_category(self.other)

        accepted = self.patch_settings(default_expense_category_id=str(mine.pk))
        refused = self.patch_settings(default_expense_category_id=str(theirs.pk))

        self.assertEqual(accepted.status_code, 200, accepted.content)
        self.assert_refused(refused, "default_expense_category_id")


class RecordCrossTenantTests(InventoryAPITestCase):
    """Suppliers and asset categories: another school's row is not listed, read or changed."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        self.rows = {
            SUPPLIERS_URL: (
                supplier(self.tenant, name="Mine"),
                supplier(self.other, name="Theirs"),
            ),
            ASSET_CATEGORIES_URL: (
                asset_category(self.tenant, name="Mine"),
                asset_category(self.other, name="Theirs"),
            ),
        }

    def test_a_list_holds_only_this_schools_rows(self) -> None:
        for url in self.rows:
            with self.subTest(url):
                self.assertEqual(self.names(self.client.get(url)), ["Mine"])

    def test_retrieve_answers_404(self) -> None:
        for url, (mine, theirs) in self.rows.items():
            with self.subTest(url):
                self.assertEqual(self.client.get(f"{url}/{mine.pk}").status_code, 200)
                self.assertEqual(self.client.get(f"{url}/{theirs.pk}").status_code, 404)

    def test_update_answers_404_and_changes_nothing(self) -> None:
        for url, (mine, theirs) in self.rows.items():
            with self.subTest(url):
                body = {"name": "Renamed"}
                accepted = self.client.patch(f"{url}/{mine.pk}", body, format="json")
                refused = self.client.patch(f"{url}/{theirs.pk}", body, format="json")

                self.assertEqual(accepted.status_code, 200, accepted.content)
                self.assertEqual(refused.status_code, 404)
                with tenant_context(self.other.id):
                    theirs.refresh_from_db()
                self.assertEqual(theirs.name, "Theirs")

    def test_the_other_schools_category_cannot_be_a_parent(self) -> None:
        mine, theirs = self.rows[ASSET_CATEGORIES_URL]
        moved = asset_category(self.tenant, name="Moved")
        detail = f"{ASSET_CATEGORIES_URL}/{moved.pk}"

        for parent, accepted in ((theirs, False), (mine, True)):
            with self.subTest(parent=parent.name):
                parent_id = str(parent.pk)
                created = self.client.post(
                    ASSET_CATEGORIES_URL, {"name": "New", "parent_id": parent_id}, format="json"
                )
                updated = self.client.patch(detail, {"parent_id": parent_id}, format="json")
                if accepted:
                    self.assertEqual(created.status_code, 201, created.content)
                    self.assertEqual(updated.status_code, 200, updated.content)
                else:
                    self.assert_refused(created, "parent_id")
                    self.assert_refused(updated, "parent_id")
