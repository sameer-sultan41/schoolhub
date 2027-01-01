"""`POST /stock-items:import`: good rows become stock items, the others are reported.

What both imports share is covered in `assets/tests/test_import.py`.
"""

from __future__ import annotations

from decimal import Decimal
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile

from apps.inventory_assets.models import StockItem
from apps.inventory_assets.spreadsheet_imports import UNREADABLE_CELL
from apps.inventory_assets.stock_items.import_stock_items import StockItemImporter
from apps.inventory_assets.tasks import import_stock_items_task
from apps.inventory_assets.tests.base import STOCK_ITEMS_URL, StockTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset_category,
    authenticate,
    campus,
    disable_feature,
    grant,
    grant_default_role,
    stock_item,
)
from apps.inventory_assets.tests.imports import ImportTestMixin
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

IMPORT = "inventory.stock-item.import"


class StockImportTestCase(ImportTestMixin, StockTestCase):
    import_url = f"{STOCK_ITEMS_URL}:import"

    def valid_row(self) -> dict[str, str]:
        return {"name": "Paper", "unit": "ream", "campus_code": self.campus.code}

    def stored_names(self) -> list[str]:
        with tenant_context(self.tenant.id):
            return list(StockItem.objects.order_by("name").values_list("name", flat=True))


class StockImportTests(StockImportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(IMPORT)

    def test_good_rows_are_kept_and_bad_ones_listed(self) -> None:
        result = self.import_rows({"name": "First"}, {"name": ""}, {"unit": ""}, {"name": "Fourth"})

        self.assertEqual((result["total"], result["succeeded"], result["failed"]), (4, 2, 2))
        self.assertEqual(self.refused(result), [("3", "name"), ("4", "unit")])
        self.assertEqual(self.stored_names(), ["First", "Fourth"])

    def test_every_column_is_stored_and_the_opening_stock_posted(self) -> None:
        category = asset_category(self.tenant, name="Stationery")

        self.import_rows(
            {
                "sku": " P-1 ",
                "category": "stationery",
                "storage_location": "Shelf 2",
                "reorder_level": "5.50",
                "opening_quantity": "12",
                "opening_unit_cost": "4.25",
            }
        )

        with tenant_context(self.tenant.id):
            item = StockItem.objects.get()
        self.assertEqual((item.sku, item.unit, item.storage_location), ("P-1", "ream", "Shelf 2"))
        self.assertEqual((item.asset_category_id, item.campus_id), (category.pk, self.campus.pk))
        self.assertEqual(item.reorder_level, Decimal("5.50"))
        self.assertEqual((item.current_quantity, item.unit_cost), (Decimal(12), Decimal("4.25")))
        self.assertEqual(item.created_by, self.user.pk)
        (movement,) = self.movements_of(item)
        self.assertEqual((movement.is_opening, movement.created_by), (True, self.user.pk))
        after = self.audit_entry("create", item).after
        self.assertEqual((after["sku"], after["current_quantity"]), ("P-1", "12.00"))
        self.assertEqual(self.audit_entry("create", movement).after["unit_cost"], "4.25")

    def test_a_row_without_opening_stock_posts_nothing(self) -> None:
        self.import_rows({"opening_quantity": "0"})

        with tenant_context(self.tenant.id):
            item = StockItem.objects.get()
        self.assertEqual(self.movements_of(item), [])

    def test_a_sku_used_twice_on_one_campus_is_refused(self) -> None:
        annex = campus(self.tenant)

        result = self.import_rows(
            {"name": "Kept", "sku": "P-1"},
            {"name": "Other case", "sku": " p-1 "},
            {"name": "Annex", "sku": "P-1", "campus_code": annex.code},
        )

        self.assertEqual(self.refused(result), [("3", "sku")])
        self.assertEqual(
            result["errors"][0]["issue"],
            "An earlier row of this file has the same SKU on this campus.",
        )
        self.assertEqual(self.stored_names(), ["Annex", "Kept"])

    def test_a_sku_already_registered_is_refused_and_leaves_nothing(self) -> None:
        stock_item(self.tenant, name="Registered", sku="P-1", campus=self.campus)

        result = self.import_rows({"sku": "p-1", "opening_quantity": "5"}, {"name": "New"})

        self.assertEqual(self.refused(result), [("2", "sku")])
        self.assertEqual(
            result["errors"][0]["issue"], "This campus already has a stock item with this SKU."
        )
        self.assertEqual(self.stored_names(), ["New", "Registered"])

    def test_rows_without_a_sku_never_repeat_each_other(self) -> None:
        result = self.import_rows({"name": "Chalk"}, {"name": "Paper"})

        self.assertEqual(result["errors"], [])
        self.assertEqual(self.stored_names(), ["Chalk", "Paper"])

    def test_each_bad_value_is_keyed_to_its_column(self) -> None:
        cases = (
            ("category", "Boats"),
            ("campus_code", "NOWHERE"),
            ("reorder_level", "-1"),
            ("opening_quantity", "1.234"),
            ("opening_quantity", "many"),
            # A cost with no quantity has nothing to value.
            ("opening_unit_cost", "4.25"),
            ("sku", "S" * 200),
        )
        result = self.import_rows(*({column: value} for column, value in cases), {})

        expected = [(str(row), column) for row, (column, _) in enumerate(cases, start=2)]
        self.assertEqual(self.refused(result), expected)
        self.assertEqual(result["succeeded"], 1)

    def test_a_nul_character_is_refused_in_its_own_cell(self) -> None:
        columns = StockItemImporter.columns()

        result = self.import_rows(*({column: "go\x00od"} for column in columns))

        expected = [(str(row), column) for row, column in enumerate(columns, start=2)]
        self.assertEqual(self.refused(result), expected)
        self.assertEqual({error["issue"] for error in result["errors"]}, {UNREADABLE_CELL})
        self.assertEqual(self.stored_names(), [])

    def test_a_second_delivery_imports_nothing_twice(self) -> None:
        job = self.run_job(self.import_url, self.file({"name": "Once"}))

        import_stock_items_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        self.assertEqual(self.stored_names(), ["Once"])

    def test_a_file_without_a_required_column_fails_and_says_which(self) -> None:
        upload = SimpleUploadedFile("stock.csv", b"name,campus_code\nPaper,A\n")

        job = self.run_job(self.import_url, {"file": upload})

        self.assertEqual(job.status, "failed")
        self.assertIn("unit", job.error)

    def test_the_request_is_audited_and_a_refused_row_is_not(self) -> None:
        job = self.run_job(self.import_url, self.file({"name": "Good"}, {"reorder_level": "-1"}))

        self.assertEqual(self.audit_entry("import", job).after["filename"], "rows.csv")
        with tenant_context(self.tenant.id):
            entries = AuditLog.objects.filter(
                action="create", resource_type=StockItem._meta.label_lower
            )
            self.assertEqual([entry.after["name"] for entry in entries], ["Good"])


class StockImportRefusalTests(StockImportTestCase):
    def test_a_campus_out_of_scope_answers_as_an_unknown_one(self) -> None:
        away = campus(self.tenant)
        grant(self.user, IMPORT, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        result = self.import_rows(
            {"campus_code": away.code}, {"campus_code": "NOWHERE"}, {"name": "Mine"}
        )

        self.assertEqual(self.refused(result), [("2", "campus_code"), ("3", "campus_code")])
        out_of_scope, unknown = (error["issue"] for error in result["errors"])
        self.assertEqual(out_of_scope, unknown)
        self.assertEqual(self.stored_names(), ["Mine"])

    def test_the_import_key_is_required(self) -> None:
        self.allow(
            "inventory.stock-item.view",
            "inventory.stock-item.create",
            "inventory.stock-item.update",
            "inventory.asset.import",
        )
        self.assertEqual(self.post_file(self.file({})).status_code, 403)

        self.allow(IMPORT)
        self.assertEqual(self.post_file(self.file({})).status_code, 202)

    def test_only_the_role_that_creates_stock_items_imports_them(self) -> None:
        for slug, expected in (("store_keeper", 202), ("school_admin", 403), ("it_admin", 403)):
            with self.subTest(slug):
                caller = UserFactory(tenant=self.tenant)
                grant_default_role(caller, slug)
                authenticate(self.client, caller)
                self.assertEqual(self.post_file(self.file({})).status_code, expected)

    def test_the_module_must_be_on(self) -> None:
        self.allow(IMPORT)
        self.assertEqual(self.post_file(self.file({})).status_code, 202)

        disable_feature(self.tenant, "module.inventory")
        self.assertEqual(self.post_file(self.file({})).status_code, 403)

    def test_a_file_over_the_row_or_size_limit_starts_no_job(self) -> None:
        self.allow(IMPORT)
        for limit in (
            "apps.inventory_assets.spreadsheet_imports.MAX_IMPORT_ROWS",
            "core.imports.tabular.MAX_IMPORT_FILE_BYTES",
        ):
            with self.subTest(limit), patch(limit, 1):
                self.assert_refused(self.post_file(self.file({}, {})), "file")
        self.assertEqual(self.job_count(), 0)

        self.assertEqual(self.post_file(self.file({}, {})).status_code, 202)
