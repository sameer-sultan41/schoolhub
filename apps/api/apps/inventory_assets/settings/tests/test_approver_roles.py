"""`GET /inventory/approver-roles`: exactly the roles an approval tier accepts.

Another school's role is covered in `tests/test_cross_tenant.py`.
"""

from __future__ import annotations

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.inventory_assets.settings.services import PO_APPROVE_KEY
from apps.inventory_assets.tests.base import APPROVER_ROLES_URL, InventoryAPITestCase
from apps.inventory_assets.tests.factories import disable_feature
from core.rbac.models import Permission, Role


class ApproverRolesTests(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("inventory.setting.view", "inventory.setting.update")

    def role(self, name: str, *, approves: bool = True, **fields) -> Role:
        role = Role.objects.create(
            tenant=self.tenant, slug=name.lower().replace(" ", "-"), name=name, **fields
        )
        if approves:
            role.permissions.add(Permission.objects.get(key=PO_APPROVE_KEY))
        return role

    def listed(self) -> list[dict]:
        response = self.client.get(APPROVER_ROLES_URL, {"page_size": 100})
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def listed_names(self) -> list[str]:
        return [row["name"] for row in self.listed()]

    def test_a_role_is_listed_with_its_id_and_name_only(self) -> None:
        role = self.role("Buyer")

        self.assertIn({"id": str(role.pk), "name": "Buyer"}, self.listed())

    def test_the_shared_default_approvers_are_listed(self) -> None:
        shared = Role.objects.get(tenant=None, slug="school_owner", deleted_at__isnull=True)

        self.assertIn(str(shared.pk), [row["id"] for row in self.listed()])

    def test_a_role_without_the_approve_key_is_not_listed(self) -> None:
        self.role("Buyer")
        self.role("Porter", approves=False)

        names = self.listed_names()

        self.assertIn("Buyer", names)
        self.assertNotIn("Porter", names)

    def test_a_deleted_role_is_not_listed(self) -> None:
        self.role("Buyer")
        self.role("Old buyer", deleted_at=timezone.now())

        names = self.listed_names()

        self.assertIn("Buyer", names)
        self.assertNotIn("Old buyer", names)

    def test_a_portal_role_is_not_listed(self) -> None:
        self.role("Buyer")
        self.role("Parent buyer", is_restricted_principal=True)

        names = self.listed_names()

        self.assertIn("Buyer", names)
        self.assertNotIn("Parent buyer", names)

    def test_every_listed_role_is_accepted_in_a_tier(self) -> None:
        self.role("Buyer")
        role_ids = [row["id"] for row in self.listed()]
        self.assertGreater(len(role_ids), 1)

        response = self.patch_settings(po_approval_tiers=[{"up_to": None, "role_ids": role_ids}])

        self.assertEqual(response.status_code, 200, response.content)

    def test_roles_are_ordered_by_name(self) -> None:
        for name in ("AAA second", "AAA first", "AAA third"):
            self.role(name)

        names = [name for name in self.listed_names() if name.startswith("AAA")]

        self.assertEqual(names, ["AAA first", "AAA second", "AAA third"])

    def test_the_list_is_paged(self) -> None:
        for name in ("AAA first", "AAA second"):
            self.role(name)

        response = self.client.get(APPROVER_ROLES_URL, {"page_size": 1, "page": 2})

        self.assertEqual(self.names(response), ["AAA second"])

    def test_query_count_is_constant(self) -> None:
        def query_count() -> int:
            with CaptureQueriesContext(connection) as queries:
                self.listed()
            return len(queries)

        self.role("Buyer")
        query_count()  # Fills the permission and feature caches.
        one = query_count()
        for number in range(3):
            self.role(f"Buyer {number}")
        query_count()  # Adding a role may clear those caches.

        self.assertEqual(query_count(), one)


class ApproverRolesAccessTests(InventoryAPITestCase):
    def test_the_setting_view_key_is_needed(self) -> None:
        self.assertEqual(self.client.get(APPROVER_ROLES_URL).status_code, 403)

        self.allow("inventory.setting.view")

        self.assertEqual(self.client.get(APPROVER_ROLES_URL).status_code, 200)

    def test_a_school_without_the_module_is_refused(self) -> None:
        self.allow("inventory.setting.view")
        self.assertEqual(self.client.get(APPROVER_ROLES_URL).status_code, 200)
        disable_feature(self.tenant, "module.inventory")

        response = self.client.get(APPROVER_ROLES_URL)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")
