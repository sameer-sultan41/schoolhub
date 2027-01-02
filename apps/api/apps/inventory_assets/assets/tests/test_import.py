"""`POST /assets:import`: good rows become assets, the others are reported by row and column."""

from __future__ import annotations

import csv
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile

from apps.inventory_assets.assets.import_assets import AssetImporter
from apps.inventory_assets.models import Asset
from apps.inventory_assets.spreadsheet_imports import UNREADABLE_CELL
from apps.inventory_assets.tasks import import_assets_task
from apps.inventory_assets.tests.base import ASSETS_URL, AssetTestCase
from apps.inventory_assets.tests.factories import (
    asset,
    asset_category,
    campus,
    disable_feature,
    grant,
    grant_default_role,
)
from apps.inventory_assets.tests.imports import ImportTestMixin, sheet_rows_read
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

IMPORT_URL = f"{ASSETS_URL}:import"
IMPORT = "inventory.asset.import"


class AssetImportTestCase(ImportTestMixin, AssetTestCase):
    import_url = IMPORT_URL

    def setUp(self) -> None:
        super().setUp()
        self.category = asset_category(self.tenant, name="Laptops")

    def valid_row(self) -> dict[str, str]:
        return {"name": "Projector", "category": "Laptops", "campus_code": self.campus.code}

    def stored_names(self) -> list[str]:
        with tenant_context(self.tenant.id):
            return list(Asset.objects.order_by("name").values_list("name", flat=True))


class AssetImportTests(AssetImportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(IMPORT)

    def test_import_reports_bad_rows_and_keeps_good_ones(self) -> None:
        result = self.import_rows({"name": "First"}, {"name": ""}, {"name": "Third"})

        self.assertEqual((result["total"], result["succeeded"], result["failed"]), (3, 2, 1))
        self.assertEqual(self.refused(result), [("3", "name")])
        self.assertEqual(self.stored_names(), ["First", "Third"])

    def test_a_csv_that_cannot_be_read_ends_as_a_failed_job_that_says_why(self) -> None:
        content = f"name,category,campus_code\n{'x' * (csv.field_size_limit() + 1)},Laptops,A\n"
        upload = SimpleUploadedFile("assets.csv", content.encode(), content_type="text/csv")

        job = self.run_job(IMPORT_URL, {"file": upload})

        self.assertEqual(job.status, "failed")
        self.assertIn("could not be read as CSV", job.error)
        self.assertEqual(self.stored_names(), [])

    def test_a_csv_saved_for_macintosh_is_imported(self) -> None:
        upload = self.file({"name": "First"}, {"name": "Second"})["file"]
        content = upload.read().replace(b"\n", b"\r")

        job = self.run_job(IMPORT_URL, {"file": SimpleUploadedFile("assets.csv", content)})

        self.assertEqual(job.status, "succeeded", job.error)
        self.assertEqual(self.stored_names(), ["First", "Second"])

    def test_every_column_is_stored_and_the_asset_starts_in_store(self) -> None:
        self.import_rows(
            {
                "asset_tag": " LAP-7 ",
                "serial_no": "SN-1",
                "condition": "fair",
                "purchase_date": "2026-01-05",
                "purchase_cost": "1250.50",
                "warranty_expiry": "2028-01-05",
                "status": "disposed",
            }
        )

        with tenant_context(self.tenant.id):
            row = Asset.objects.get()
        self.assertEqual((row.asset_tag, row.serial_no, row.condition), ("LAP-7", "SN-1", "fair"))
        self.assertEqual((row.asset_category_id, row.campus_id), (self.category.pk, self.campus.pk))
        self.assertEqual(
            (str(row.purchase_date), str(row.purchase_cost), str(row.warranty_expiry)),
            ("2026-01-05", "1250.50", "2028-01-05"),
        )
        self.assertEqual(row.status, "in_store")
        self.assertEqual(row.created_by, self.user.pk)

    def test_import_refuses_duplicate_tags_within_the_file(self) -> None:
        result = self.import_rows(
            {"name": "Kept", "asset_tag": "LAP-1"},
            {"name": "Other case", "asset_tag": "lap-1"},
            {"name": "Spaced", "asset_tag": " LAP-1 "},
        )

        self.assertEqual(self.refused(result), [("3", "asset_tag"), ("4", "asset_tag")])
        for error in result["errors"]:
            self.assertIn("earlier row of this file", error["issue"])
        self.assertEqual(self.stored_names(), ["Kept"])

    def test_a_tag_already_registered_is_refused_in_any_case(self) -> None:
        asset(self.tenant, name="Registered", asset_tag="LAP-1")

        result = self.import_rows({"asset_tag": "lap-1"}, {"name": "New", "asset_tag": "LAP-2"})

        self.assertEqual(self.refused(result), [("2", "asset_tag")])
        self.assertEqual(self.stored_names(), ["New", "Registered"])

    def test_a_blank_tag_is_allocated_around_the_tags_of_the_file(self) -> None:
        # AST-00001 is the first tag of the default pattern.
        result = self.import_rows(
            {"name": "Blank", "asset_tag": ""}, {"name": "Given", "asset_tag": "AST-00001"}
        )

        self.assertEqual(result["errors"], [])
        with tenant_context(self.tenant.id):
            tags = dict(Asset.objects.values_list("name", "asset_tag"))
        self.assertEqual(tags, {"Blank": "AST-00002", "Given": "AST-00001"})

    def test_a_refused_row_keeps_its_tag_for_the_corrected_upload(self) -> None:
        refused = {"name": "Refused", "asset_tag": "ast-00001", "category": "Boats"}
        result = self.import_rows(refused, {"name": "Blank", "asset_tag": ""})
        self.assertEqual(self.refused(result), [("2", "category")])

        result = self.import_rows(refused | {"category": "Laptops"})

        self.assertEqual(result["errors"], [])
        with tenant_context(self.tenant.id):
            tags = dict(Asset.objects.values_list("name", "asset_tag"))
        self.assertEqual(tags, {"Blank": "AST-00002", "Refused": "ast-00001"})

    def test_import_rejects_an_unknown_category_or_campus(self) -> None:
        result = self.import_rows({"category": "Boats"}, {"campus_code": "NOWHERE"}, {})

        self.assertEqual(self.refused(result), [("2", "category"), ("3", "campus_code")])
        self.assertEqual(result["succeeded"], 1)

    def test_an_ambiguous_category_needs_its_parent(self) -> None:
        for name in ("Science", "Sports"):
            parent = asset_category(self.tenant, name=name)
            child = asset_category(self.tenant, name="Kits", parent=parent)

        result = self.import_rows({"category": "kits"}, {"category": "sports/KITS"})

        self.assertEqual(self.refused(result), [("2", "category")])
        self.assertIn("Parent / Child", result["errors"][0]["issue"])
        with tenant_context(self.tenant.id):
            self.assertEqual(Asset.objects.get().asset_category_id, child.pk)

    def test_an_inactive_campus_is_refused(self) -> None:
        closed = campus(self.tenant, is_active=False)

        result = self.import_rows({"campus_code": closed.code}, {})

        self.assertEqual(self.refused(result), [("2", "campus_code")])
        self.assertEqual(result["succeeded"], 1)

    def test_each_bad_value_is_keyed_to_its_column(self) -> None:
        cases = (
            ("purchase_cost", "-1"),
            ("purchase_cost", "1.234"),
            ("purchase_cost", "99999999999.00"),
            ("purchase_date", "31/12/2026"),
            ("warranty_expiry", "soon"),
            ("condition", "shiny"),
            ("asset_tag", "T" * 200),
        )
        result = self.import_rows(*({column: value} for column, value in cases), {})

        expected = [(str(row), column) for row, (column, _) in enumerate(cases, start=2)]
        self.assertEqual(self.refused(result), expected)
        self.assertEqual(result["succeeded"], 1)

    def test_a_nul_character_is_refused_in_its_own_cell(self) -> None:
        columns = AssetImporter.columns()

        result = self.import_rows(*({column: "go\x00od"} for column in columns), {"name": "Good"})

        expected = [(str(row), column) for row, column in enumerate(columns, start=2)]
        self.assertEqual(self.refused(result), expected)
        self.assertEqual({error["issue"] for error in result["errors"]}, {UNREADABLE_CELL})
        self.assertEqual(self.stored_names(), ["Good"])

    def test_a_second_delivery_imports_nothing_twice(self) -> None:
        job = self.run_job(IMPORT_URL, self.file({"name": "Once"}))

        import_assets_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        self.assertEqual(self.stored_names(), ["Once"])

    def test_a_file_without_a_required_column_fails_and_says_which(self) -> None:
        upload = SimpleUploadedFile("assets.csv", b"name,category\nProjector,Laptops\n")

        job = self.run_job(IMPORT_URL, {"file": upload})

        self.assertEqual(job.status, "failed")
        self.assertIn("campus_code", job.error)

    def test_an_unexpected_failure_does_not_show_its_text(self) -> None:
        with patch.object(AssetImporter, "run", side_effect=RuntimeError("secret detail")):
            job = self.run_job(IMPORT_URL, self.file({}))

        self.assertEqual(job.status, "failed")
        self.assertTrue(job.error)
        self.assertNotIn("secret", job.error)

    def test_the_request_is_audited(self) -> None:
        job = self.run_job(IMPORT_URL, self.file({}))

        self.assertEqual(self.audit_entry("import", job).after["filename"], "rows.csv")

    def test_each_imported_asset_is_audited_as_a_created_one(self) -> None:
        self.allow("inventory.asset.create")
        by_hand = Asset(pk=self.create(name="By hand").json()["data"]["id"])

        self.import_rows({"name": "First", "asset_tag": "LAP-1"}, {"name": "Second"})

        with tenant_context(self.tenant.id):
            first, second = Asset.objects.exclude(pk=by_hand.pk).order_by("name")
        after = self.audit_entry("create", first).after
        self.assertEqual((after["id"], after["asset_tag"]), (str(first.pk), "LAP-1"))
        self.assertEqual(set(after), set(self.audit_entry("create", by_hand).after))
        self.assertEqual(self.audit_entry("create", second).after["name"], "Second")

    def test_a_refused_row_writes_no_create_entry(self) -> None:
        asset(self.tenant, asset_tag="LAP-1")

        # Refused by the file, by the serializer and by the database.
        self.import_rows(
            {"name": "Good", "asset_tag": "LAP-2"},
            {"asset_tag": "LAP-2"},
            {"purchase_cost": "-1"},
            {"asset_tag": "lap-1"},
        )

        with tenant_context(self.tenant.id):
            entries = AuditLog.objects.filter(
                action="create", resource_type=Asset._meta.label_lower
            )
            self.assertEqual([entry.after["name"] for entry in entries], ["Good"])


class AssetImportRefusalTests(AssetImportTestCase):
    def test_a_campus_out_of_scope_answers_as_an_unknown_one(self) -> None:
        away = campus(self.tenant)
        grant(self.user, IMPORT, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        # Alone, and with a second error in the row: both must be refused at the same step.
        for other, columns in (
            ({}, {"campus_code"}),
            ({"purchase_cost": "-1"}, {"campus_code", "purchase_cost"}),
        ):
            with self.subTest(other=other):
                result = self.import_rows(
                    {"campus_code": away.code} | other, {"campus_code": "NOWHERE"} | other
                )

                errors: dict[str, dict[str, str]] = {"2": {}, "3": {}}
                for error in result["errors"]:
                    errors[error["row"]][error["field"]] = error["issue"]
                self.assertEqual(errors["2"], errors["3"])
                self.assertEqual(set(errors["3"]), columns)

        self.import_rows({"name": "Mine"})
        self.assertEqual(self.stored_names(), ["Mine"])

    def test_the_import_key_is_required(self) -> None:
        self.allow("inventory.asset.view", "inventory.asset.create", "inventory.asset.update")
        self.assertEqual(self.post_file(self.file({})).status_code, 403)

        self.allow(IMPORT)
        self.assertEqual(self.post_file(self.file({})).status_code, 202)

    def test_it_admin_imports_but_does_not_print_labels(self) -> None:
        grant_default_role(self.user, "it_admin")
        body = {"asset_ids": [str(asset(self.tenant).pk)]}

        self.assertEqual(self.post_file(self.file({})).status_code, 202)
        printed = self.client.post(f"{ASSETS_URL}:print-labels", body, format="json")
        self.assertEqual(printed.status_code, 403)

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

    def test_the_upload_is_read_no_further_than_the_row_limit(self) -> None:
        self.allow(IMPORT)
        limit = "apps.inventory_assets.spreadsheet_imports.MAX_IMPORT_ROWS"

        with patch(limit, 3), sheet_rows_read() as read:
            response = self.post_file(self.workbook(rows=40))

        self.assert_refused(response, "file")
        self.assertIn("at most 3 rows at a time", response.content.decode())
        # The header, the three rows and the one too many.
        self.assertEqual(len(read), 5)
        self.assertEqual(self.job_count(), 0)

    def test_the_job_is_read_no_further_than_the_row_limit(self) -> None:
        self.allow(IMPORT)

        with patch("apps.inventory_assets.tasks.MAX_IMPORT_ROWS", 3), sheet_rows_read() as read:
            job = self.run_job(IMPORT_URL, self.workbook(rows=40))

        self.assertEqual(job.status, "failed")
        self.assertIn("at most 3 rows", job.error)
        # All 41 by the upload, whose limit is untouched, then five by the job.
        self.assertEqual(len(read), 41 + 5)
        self.assertEqual(self.stored_names(), [])

    def test_the_row_limit_is_a_thousand(self) -> None:
        self.allow(IMPORT)

        self.assert_refused(self.post_file(self.file(*[{}] * 1001)), "file")
        self.assertEqual(self.post_file(self.file(*[{}] * 1000)).status_code, 202)
