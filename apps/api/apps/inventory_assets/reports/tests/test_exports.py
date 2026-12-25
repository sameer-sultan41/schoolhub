"""`POST /inventory/reports/{kind}:export` and the file it makes."""

from __future__ import annotations

import io
from decimal import Decimal
from unittest import mock

from openpyxl import load_workbook

from apps.inventory_assets.models import AssetStatus
from apps.inventory_assets.reports.services import (
    ASSET_REGISTER,
    AUDIT_VARIANCE,
    EXPORT_JOB,
    MAINTENANCE_COST,
    PROCUREMENT,
    STOCK_CONSUMPTION,
    STOCK_VALUATION,
)
from apps.inventory_assets.reports.tests.base import (
    EDGE_DAY,
    EDGES,
    EXPORT,
    KINDS,
    LABEL_COLUMNS,
    REPORTS_URL,
    VIEW,
    ExportTestCase,
    ReportTestCase,
    counted_audit,
    fill_campus,
    moved,
    stocked,
    utc,
)
from apps.inventory_assets.tasks import EXPORT_FAILED, export_report_task
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    authenticate,
    campus,
    grant,
    stock_item,
)
from core.exports import tabular
from core.exports.scope import MISSING_SCOPE_PERMISSION
from core.files.models import File
from core.jobs.models import BackgroundJob
from core.jobs.services import create_job
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class ExportPermissionTests(ReportTestCase):
    def test_export_needs_the_export_key(self) -> None:
        for kind in KINDS:
            with self.subTest(kind=kind):
                user = UserFactory(tenant=self.tenant)
                self.allow(VIEW, user=user)
                authenticate(self.client, user)
                url = f"{REPORTS_URL}/{kind}:export"
                self.assertEqual(self.client.post(url, {}, format="json").status_code, 403)

                self.allow(EXPORT, user=user)
                self.assertEqual(self.client.post(url, {}, format="json").status_code, 202)


class ReportExportTests(ExportTestCase):
    def test_the_csv_holds_the_rows_and_nothing_else(self) -> None:
        asset(
            self.tenant,
            campus=self.campus,
            asset_tag="A-1",
            name="Desk",
            condition="good",
            purchase_cost=Decimal("100.00"),
        )
        asset(self.tenant, asset_tag="A-2", status=AssetStatus.LOST, purchase_cost=None)

        first, second = self.exported_rows(ASSET_REGISTER)

        self.assertEqual(
            first,
            {
                "asset_tag": "A-1",
                "name": "Desk",
                "category": "",
                "campus": self.campus.name,
                "status": "in_store",
                "condition": "good",
                "holder": "",
                "supplier": "",
                "purchase_date": "",
                "purchase_cost": "100.00",
                "value": "100.00",
            },
        )
        self.assertEqual((second["asset_tag"], second["value"]), ("A-2", ""))

    def test_export_neutralises_formula_cells(self) -> None:
        asset(self.tenant, name="=1+1")

        self.assertEqual([row["name"] for row in self.exported_rows(ASSET_REGISTER)], ["'=1+1"])

    def test_a_shortage_is_exported_as_a_negative_number(self) -> None:
        paper = stock_item(self.tenant, campus=self.campus, name="Paper")
        stocked(paper, 10, "2.00", at=utc(6, 1))
        counted_audit(self.tenant, [(paper, 8)], counted_at=utc(6, 10), closed_at=utc(6, 14))

        (row,) = self.exported_rows(AUDIT_VARIANCE)

        self.assertEqual((row["variance"], row["variance_value"]), ("-2.00", "-4.00"))

    def test_the_job_keeps_the_filters_and_the_schools_time_zone(self) -> None:
        self.use_karachi_time()
        paper = stock_item(self.tenant, campus=self.campus, name="Paper")
        stocked(paper, 100, "1.00", at=utc(6, 1))
        for quantity, moment in zip((1, 2, 4, 8), EDGES.values(), strict=True):
            moved(paper, "issue_out", quantity, at=moment)

        rows = self.exported_rows(STOCK_CONSUMPTION, **EDGE_DAY)

        self.assertEqual([(row["item"], row["quantity"]) for row in rows], [("Paper", "6.00")])

    def test_every_report_exports_only_the_requesters_campuses(self) -> None:
        fill_campus(self.tenant, self.campus, "North")
        fill_campus(self.tenant, campus(self.tenant), "South")
        keeper = UserFactory(tenant=self.tenant)
        grant(keeper, EXPORT, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        for kind in KINDS:
            for user, expected in ((self.user, ["North", "South"]), (keeper, ["North"])):
                with self.subTest(kind=kind, expected=expected):
                    authenticate(self.client, user)
                    rows = self.exported_rows(kind)
                    labels = sorted(row[LABEL_COLUMNS[kind]].split()[0] for row in rows)
                    self.assertEqual(labels, expected)

    def test_the_other_formats(self) -> None:
        asset(self.tenant, asset_tag="A-1")

        self.export(ASSET_REGISTER, format="xlsx")
        sheet = load_workbook(io.BytesIO(self.presigner.put.call_args.kwargs["data"])).worksheets[0]
        self.assertEqual([row[0].value for row in sheet.iter_rows()], ["asset_tag", "A-1"])

        self.export(ASSET_REGISTER, format="pdf")
        self.assertTrue(self.presigner.put.call_args.kwargs["data"].startswith(b"%PDF"))

    def test_a_pdf_too_long_to_print_says_so(self) -> None:
        asset(self.tenant)
        asset(self.tenant)

        with mock.patch.object(tabular, "PDF_ROW_LIMIT", 1):
            job = self.export(ASSET_REGISTER, format="pdf")

        self.assertEqual(job.status, "failed")
        self.assertIn("export CSV or XLSX instead", job.error or "")

    def test_an_unexpected_failure_does_not_show_its_text(self) -> None:
        target = "apps.inventory_assets.reports.services.build_report_rows"
        with mock.patch(target, side_effect=RuntimeError("secret detail")):
            job = self.export(ASSET_REGISTER)

        self.assertEqual((job.status, job.error), ("failed", EXPORT_FAILED))

    def test_a_job_without_its_scope_key_fails(self) -> None:
        payload = self.export(ASSET_REGISTER).payload
        outcomes = {}
        for name, stored in {
            "complete": payload,
            "no scope key": {k: v for k, v in payload.items() if k != "scope_permission"},
        }.items():
            with tenant_context(self.tenant.id):
                job = create_job(
                    tenant_id=self.tenant.pk,
                    job_type=EXPORT_JOB,
                    payload=stored,
                    actor_id=self.user.pk,
                )
            export_report_task(
                tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
            )
            with tenant_context(self.tenant.id):
                job.refresh_from_db()
            outcomes[name] = (job.status, job.error)

        self.assertEqual(outcomes["complete"][0], "succeeded")
        self.assertEqual(outcomes["no scope key"], ("failed", MISSING_SCOPE_PERMISSION))

    def test_the_idempotency_key_is_kept_on_the_job(self) -> None:
        url = f"{REPORTS_URL}/{ASSET_REGISTER}:export"
        job = self.run_job(url, {}, format="json", headers={"Idempotency-Key": "once"})

        self.assertEqual(job.idempotency_key, "once")

    def test_a_repeated_idempotency_key_starts_no_second_job(self) -> None:
        self.assertEqual(self.export_with_key("once").status_code, 202)

        # Surrounding spaces are no part of the key.
        repeated = self.export_with_key(" once ")

        self.assertEqual(repeated.status_code, 409, repeated.content)
        self.assertEqual(self.job_keys(), ["once"])

    def test_a_blank_idempotency_key_counts_as_none(self) -> None:
        for key in ("", "  "):
            self.assertEqual(self.export_with_key(key).status_code, 202)

        self.assertEqual(self.job_keys(), [None, None])

    def test_an_idempotency_key_over_64_characters_is_refused(self) -> None:
        response = self.export_with_key("k" * 65)

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.field_errors(response), {"idempotency_key"})
        self.assertEqual(self.job_keys(), [])
        self.assertEqual(self.export_with_key("k" * 64).status_code, 202)

    def export_with_key(self, key: str):
        url = f"{REPORTS_URL}/{ASSET_REGISTER}:export"
        return self.client.post(url, {}, format="json", headers={"Idempotency-Key": key})

    def job_keys(self) -> list[str | None]:
        with tenant_context(self.tenant.id):
            jobs = BackgroundJob.objects.filter(job_type=EXPORT_JOB)
            return list(jobs.values_list("idempotency_key", flat=True))

    def test_the_request_is_audited(self) -> None:
        job = self.export(ASSET_REGISTER, format="xlsx")

        self.assertEqual(
            self.audit_entry("export", job).after, {"kind": "asset-register", "format": "xlsx"}
        )


class ExportNameTests(ExportTestCase):
    """A file still says what it covers after it was saved."""

    def named(self, kind: str, **body) -> tuple[str, str]:
        """The title inside the exported file, and its file name."""
        with mock.patch.object(tabular, "render", wraps=tabular.render) as render:
            job = self.export(kind, **body)
        self.assertEqual(job.status, "succeeded", job.error)
        with tenant_context(self.tenant.id):
            file = File.objects.get(pk=job.result["result_file_id"])
        return render.call_args.kwargs["title"], file.original_name

    def test_the_date_or_period_is_in_the_title_and_the_file_name(self) -> None:
        first, last = {"date_from": "2026-06-01"}, {"date_to": "2026-06-30"}
        cases = (
            (STOCK_VALUATION, {"as_of": "2026-03-31"}, "stock valuation, 2026-03-31"),
            (PROCUREMENT, first | last, "procurement, 2026-06-01 to 2026-06-30"),
            (MAINTENANCE_COST, first, "maintenance cost, from 2026-06-01"),
            (STOCK_CONSUMPTION, last, "stock consumption, until 2026-06-30"),
            (PROCUREMENT, {}, "procurement"),
            (ASSET_REGISTER, {}, "asset register"),
        )
        for kind, body, about in cases:
            with self.subTest(about):
                slug = about.replace(",", "").replace(" ", "-")
                self.assertEqual(
                    self.named(kind, **body), (f"Inventory {about}", f"inventory-{slug}.csv")
                )

    def test_a_valuation_of_now_names_the_schools_today(self) -> None:
        # 25 hours apart, so at any moment one of the two dates is not the server's.
        for zone in ("Pacific/Kiritimati", "Pacific/Niue"):
            with self.subTest(zone):
                self.tenant.timezone = zone
                self.tenant.save(update_fields=["timezone"])

                title, _ = self.named(STOCK_VALUATION)

                self.assertEqual(title, f"Inventory stock valuation, {self.tenant.local_date()}")

    def test_the_chosen_campus_is_named_only_to_a_user_who_reaches_it(self) -> None:
        north, south = (campus(self.tenant, name=f"{name} Campus") for name in ("North", "South"))
        keeper = UserFactory(tenant=self.tenant)
        grant(keeper, EXPORT, scope=RecordScope.CAMPUS, scope_ref=north.pk)
        authenticate(self.client, keeper)

        self.assertEqual(
            self.named(ASSET_REGISTER, campus_id=str(north.pk), format="xlsx"),
            (
                "Inventory asset register, North Campus",
                "inventory-asset-register-north-campus.xlsx",
            ),
        )
        title, _ = self.named(ASSET_REGISTER, campus_id=str(south.pk))
        self.assertEqual(title, "Inventory asset register, unknown campus")


class ReportExportFileTests(ExportTestCase):
    def setUp(self) -> None:
        super().setUp()
        asset(self.tenant)
        self.job = self.export(ASSET_REGISTER)
        self.url = f"/api/v1/inventory/report-exports/{self.job.pk}/file"

    def test_the_user_who_exported_downloads_the_file(self) -> None:
        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["download_url"], "https://files.test/report")
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertEqual(
            self.audit_entry("export_download", self.job).after,
            {"file_id": self.job.result["result_file_id"]},
        )

    def test_another_users_export_file_is_not_found(self) -> None:
        colleague = UserFactory(tenant=self.tenant)
        self.allow(VIEW, EXPORT, user=colleague)
        authenticate(self.client, colleague)

        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_the_file_needs_the_export_key(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        self.allow(VIEW, user=reader)
        authenticate(self.client, reader)

        self.assertEqual(self.client.get(self.url).status_code, 403)

    def test_the_files_endpoint_does_not_hand_it_out(self) -> None:
        self.allow("platform.file.view")
        file_id = self.job.result["result_file_id"]

        response = self.client.post(f"/api/v1/files/{file_id}:download")

        self.assertEqual(response.status_code, 404, response.content)

    def test_only_a_finished_report_export_has_a_file(self) -> None:
        for change in ({"status": "running"}, {"job_type": "inventory.asset-labels"}):
            with self.subTest(change), tenant_context(self.tenant.id):
                stored = {field: getattr(self.job, field) for field in change}
                BackgroundJob.objects.filter(pk=self.job.pk).update(**change)
                response = self.client.get(self.url)
                BackgroundJob.objects.filter(pk=self.job.pk).update(**stored)
                self.assertEqual(response.status_code, 404)
        self.assertEqual(self.client.get(self.url).status_code, 200)
