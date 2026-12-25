"""`/suppliers`: names, tags, filters, audit and access."""

from __future__ import annotations

from django.utils import timezone

from apps.inventory_assets.models import Supplier, SupplierStatus
from apps.inventory_assets.tests.base import SUPPLIERS_URL, InventoryAPITestCase
from apps.inventory_assets.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    disable_feature,
    grant_default_role,
    supplier,
)
from core.tenancy.context import tenant_context


class SupplierTests(InventoryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def create(self, **body):
        return self.client.post(SUPPLIERS_URL, body, format="json")

    def patch(self, row: Supplier, **body):
        return self.client.patch(f"{SUPPLIERS_URL}/{row.pk}", body, format="json")

    def test_a_supplier_is_created_active_and_audited(self) -> None:
        body = {
            "name": "Paper House",
            "contact_person": "Sana",
            "phone": "042-111",
            "email": "sales@example.com",
            "address": "Mall Road",
            "tax_no": "NTN-1",
            "categories": ["stationery", "books"],
        }

        response = self.create(**body)

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        self.assertEqual({key: data[key] for key in body}, body)
        self.assertEqual(data["status"], "active")
        with tenant_context(self.tenant.id):
            row = Supplier.objects.get(pk=data["id"])
        self.assertEqual((row.created_by, row.updated_by), (self.user.pk, self.user.pk))
        self.assertEqual(self.audit_entry("create", row).after["name"], "Paper House")

    def test_contact_details_left_out_are_empty_strings(self) -> None:
        response = self.create(name="Paper House")

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        details = ("contact_person", "phone", "email", "address", "tax_no")
        self.assertEqual({key: data[key] for key in details}, dict.fromkeys(details, ""))

    def test_a_deactivation_is_audited(self) -> None:
        row = supplier(self.tenant)

        response = self.patch(row, status="inactive")

        self.assertEqual(response.status_code, 200, response.content)
        with tenant_context(self.tenant.id):
            row.refresh_from_db()
        self.assertEqual((row.status, row.updated_by), ("inactive", self.user.pk))
        entry = self.audit_entry("update", row)
        self.assertEqual((entry.before["status"], entry.after["status"]), ("active", "inactive"))

    def test_supplier_name_is_unique_per_tenant_ignoring_case(self) -> None:
        taken = supplier(self.tenant, name="Paper House")
        other = supplier(self.tenant, name="Book Mart")

        self.assert_refused(self.create(name="PAPER house"), "name")
        self.assert_refused(self.patch(other, name="paper HOUSE"), "name")
        recased = self.patch(taken, name="PAPER HOUSE")
        self.assertEqual(recased.status_code, 200, recased.content)

    def test_same_name_allowed_in_another_tenant(self) -> None:
        supplier(TenantFactory(), name="Paper House")

        response = self.create(name="Paper House")

        self.assertEqual(response.status_code, 201, response.content)

    def test_a_deleted_suppliers_name_can_be_used_again(self) -> None:
        supplier(self.tenant, name="Paper House", deleted_at=timezone.now())

        response = self.create(name="Paper House")

        self.assertEqual(response.status_code, 201, response.content)

    def test_categories_take_known_values_once_each(self) -> None:
        cases = {"unknown": ["groceries"], "twice": ["books", "books"], "not a list": "books"}
        for name, categories in cases.items():
            with self.subTest(name):
                response = self.create(name="Paper House", categories=categories)
                self.assertEqual(response.status_code, 400, response.content)
                (field,) = self.field_errors(response)
                self.assertTrue(field.startswith("categories"), field)

        accepted = self.create(name="Paper House", categories=["books", "vehicle_workshop"])
        self.assertEqual(accepted.status_code, 201, accepted.content)

    def test_the_list_filters_by_status_tag_and_search(self) -> None:
        supplier(self.tenant, name="Book Mart", categories=["books", "stationery"])
        supplier(self.tenant, name="Desk Co", categories=["furniture"], contact_person="Sana")
        supplier(self.tenant, name="Old Books", status=SupplierStatus.INACTIVE)
        cases = (
            ({"status": "inactive"}, ["Old Books"]),
            ({"tag": "stationery"}, ["Book Mart"]),
            ({"search": "book"}, ["Book Mart", "Old Books"]),
            ({"search": "sana"}, ["Desk Co"]),
            ({}, ["Book Mart", "Desk Co", "Old Books"]),
        )
        for params, expected in cases:
            with self.subTest(params):
                self.assertEqual(self.names(self.client.get(SUPPLIERS_URL, params)), expected)

        unknown = self.client.get(SUPPLIERS_URL, {"tag": "groceries"})
        self.assertEqual(unknown.status_code, 400, unknown.content)

    def test_there_is_no_delete(self) -> None:
        row = supplier(self.tenant)

        self.assertEqual(self.client.delete(f"{SUPPLIERS_URL}/{row.pk}").status_code, 405)


class SupplierAccessTests(InventoryAPITestCase):
    def test_each_method_needs_its_own_key(self) -> None:
        detail = f"{SUPPLIERS_URL}/{supplier(self.tenant).pk}"
        self.assertEqual(self.client.get(SUPPLIERS_URL).status_code, 403)

        self.allow("inventory.supplier.view")
        self.assertEqual(self.client.get(SUPPLIERS_URL).status_code, 200)
        body = {"name": "New"}
        self.assertEqual(self.client.post(SUPPLIERS_URL, body, format="json").status_code, 403)
        self.assertEqual(self.client.patch(detail, body, format="json").status_code, 403)

        self.allow("inventory.supplier.create")
        self.assertEqual(self.client.post(SUPPLIERS_URL, body, format="json").status_code, 201)
        self.assertEqual(self.client.patch(detail, body, format="json").status_code, 403)

        self.allow("inventory.supplier.update")
        renamed = self.client.patch(detail, {"name": "Newer"}, format="json")
        self.assertEqual(renamed.status_code, 200, renamed.content)

    def assert_role(self, slug: str, *, writes: bool) -> None:
        user = UserFactory(tenant=self.tenant)
        grant_default_role(user, slug)
        authenticate(self.client, user)
        detail = f"{SUPPLIERS_URL}/{supplier(self.tenant).pk}"

        created = self.client.post(SUPPLIERS_URL, {"name": f"By {slug}"}, format="json")
        updated = self.client.patch(detail, {"phone": "042-1"}, format="json")

        self.assertEqual(self.client.get(detail).status_code, 200)
        self.assertEqual(created.status_code, 201 if writes else 403, created.content)
        self.assertEqual(updated.status_code, 200 if writes else 403, updated.content)

    def test_librarian_and_transport_manager_can_read_suppliers_not_write(self) -> None:
        for slug in ("librarian", "transport_manager"):
            with self.subTest(slug):
                self.assert_role(slug, writes=False)

    def test_store_keeper_and_school_admin_write_suppliers(self) -> None:
        for slug in ("store_keeper", "school_admin"):
            with self.subTest(slug):
                self.assert_role(slug, writes=True)

    def test_a_school_without_the_module_is_refused(self) -> None:
        self.allow_everything()
        disable_feature(self.tenant, "module.inventory")

        response = self.client.get(SUPPLIERS_URL)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")
