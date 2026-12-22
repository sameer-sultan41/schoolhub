"""`POST /assets:print-labels` and the download of the finished sheet."""

from __future__ import annotations

import uuid
from unittest.mock import patch

import qrcode

from apps.inventory_assets.tasks import print_labels_task
from apps.inventory_assets.tests.base import ASSETS_URL, AssetTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    authenticate,
    disable_feature,
    grant,
)
from core.documents import PdfTooLarge
from core.files.models import File
from core.jobs.models import BackgroundJob
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

LABELS_URL = f"{ASSETS_URL}:print-labels"
VIEW, UPDATE = "inventory.asset.view", "inventory.asset.update"
RENDER = "core.documents.render_pdf"
LABEL = '<div class="label">'


class LabelsTestCase(AssetTestCase):
    def print_labels(self, *asset_ids: uuid.UUID, **render) -> tuple[BackgroundJob, str]:
        """The finished job and the HTML it rendered ('' when it rendered nothing)."""
        body = {"asset_ids": [str(asset_id) for asset_id in asset_ids]}
        with patch(RENDER, **({"return_value": b"%PDF-stub"} | render)) as render_pdf:
            job = self.run_job(LABELS_URL, body, format="json")
        return job, render_pdf.call_args.args[0] if render_pdf.called else ""


class PrintLabelsTests(LabelsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)

    def test_labels_pdf_has_one_label_per_asset(self) -> None:
        rows = [asset(self.tenant), asset(self.tenant)]

        with patch("qrcode.make", wraps=qrcode.make) as make:
            job, html = self.print_labels(*[row.pk for row in rows])

        self.assertEqual(job.status, "succeeded", job.error)
        self.assertEqual((job.result["count"], job.result["skipped"]), (2, 0))
        self.assertEqual(html.count(LABEL), 2)
        for row in rows:
            self.assertIn(row.asset_tag, html)
            self.assertIn(row.name, html)
        # The code holds the tag alone: no address and no id.
        encoded = [call.args[0] for call in make.call_args_list]
        self.assertCountEqual(encoded, [row.asset_tag for row in rows])

    def test_the_sheet_is_a_real_pdf(self) -> None:
        job = self.run_job(LABELS_URL, {"asset_ids": [str(asset(self.tenant).pk)]}, format="json")

        self.assertEqual(job.status, "succeeded", job.error)
        with tenant_context(self.tenant.id):
            file = File.objects.get(pk=job.result["result_file_id"])
        self.assertEqual(file.mime_type, "application/pdf")

    def test_a_repeated_id_prints_once(self) -> None:
        row = asset(self.tenant)

        job, html = self.print_labels(row.pk, row.pk)

        self.assertEqual(html.count(LABEL), 1)
        self.assertEqual((job.result["count"], job.result["skipped"]), (1, 0))

    def test_unknown_ids_are_counted_and_not_named(self) -> None:
        unknown = uuid.uuid4()

        job, _ = self.print_labels(asset(self.tenant).pk, unknown)

        self.assertEqual((job.result["count"], job.result["skipped"]), (1, 1))
        self.assertNotIn(str(unknown), str(job.result))

    def test_markup_in_a_name_or_tag_is_escaped(self) -> None:
        row = asset(self.tenant, name="<b>Lamp</b>", asset_tag="<i>T1</i>")

        _, html = self.print_labels(row.pk)

        self.assertIn("&lt;b&gt;Lamp&lt;/b&gt;", html)
        self.assertIn("&lt;i&gt;T1&lt;/i&gt;", html)
        self.assertNotIn("<b>Lamp", html)
        self.assertNotIn("<i>T1", html)

    def test_no_printable_asset_fails_with_a_message(self) -> None:
        job, html = self.print_labels(uuid.uuid4())

        self.assertEqual((job.status, html), ("failed", ""))
        self.assertIn("None of these assets", job.error)

    def test_a_sheet_too_large_asks_for_fewer_assets(self) -> None:
        job, _ = self.print_labels(asset(self.tenant).pk, side_effect=PdfTooLarge("internal"))

        self.assertEqual(job.status, "failed")
        self.assertIn("fewer assets", job.error)

    def test_an_unexpected_failure_does_not_show_its_text(self) -> None:
        job, _ = self.print_labels(asset(self.tenant).pk, side_effect=RuntimeError("secret"))

        self.assertEqual(job.status, "failed")
        self.assertTrue(job.error)
        self.assertNotIn("secret", job.error)

    def test_the_body_holds_1_to_500_different_ids(self) -> None:
        ids = [str(uuid.uuid4()) for _ in range(501)]
        for asset_ids, expected in (
            ([], 400),
            (ids, 400),
            (["not-an-id"], 400),
            ([*ids[:500], ids[0]], 202),
        ):
            with self.subTest(count=len(asset_ids), expected=expected):
                body = {"asset_ids": asset_ids}
                response = self.client.post(LABELS_URL, body, format="json")
                self.assertEqual(response.status_code, expected, response.content)

    def test_a_second_delivery_prints_nothing_twice(self) -> None:
        job, _ = self.print_labels(asset(self.tenant).pk)

        with patch(RENDER, return_value=b"%PDF-stub"):
            print_labels_task(
                tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
            )

        with tenant_context(self.tenant.id):
            self.assertEqual(str(File.objects.get().pk), job.result["result_file_id"])

    def test_the_request_is_audited(self) -> None:
        job, _ = self.print_labels(asset(self.tenant).pk)

        self.assertEqual(self.audit_entry("print_labels", job).after["count"], 1)

    def test_the_module_must_be_on(self) -> None:
        body = {"asset_ids": [str(asset(self.tenant).pk)]}
        self.assertEqual(self.client.post(LABELS_URL, body, format="json").status_code, 202)

        disable_feature(self.tenant, "module.inventory")
        self.assertEqual(self.client.post(LABELS_URL, body, format="json").status_code, 403)


class LabelScopeTests(LabelsTestCase):
    def test_an_asset_out_of_scope_is_skipped(self) -> None:
        mine, away = asset(self.tenant, campus=self.campus), asset(self.tenant)
        cases = {
            "update": {VIEW: None, UPDATE: self.campus},
            "view": {VIEW: self.campus, UPDATE: None},
        }
        for narrowed, places in cases.items():
            with self.subTest(narrowed=narrowed):
                user = UserFactory(tenant=self.tenant)
                authenticate(self.client, user)
                for key, place in places.items():
                    scope = RecordScope.CAMPUS if place else RecordScope.ALL
                    grant(user, key, scope=scope, scope_ref=place.pk if place else None)

                job, html = self.print_labels(mine.pk, away.pk)

                self.assertEqual((job.result["count"], job.result["skipped"]), (1, 1))
                self.assertIn(mine.asset_tag, html)
                self.assertNotIn(away.asset_tag, html)


class LabelFileTests(LabelsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE, "platform.file.view")
        self.job, _ = self.print_labels(asset(self.tenant, campus=self.campus).pk)
        self.url = f"{ASSETS_URL}/label-jobs/{self.job.pk}/file"

    def test_the_user_who_printed_downloads_the_sheet(self) -> None:
        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["data"]["download_url"])

    def test_another_user_with_the_same_keys_cannot(self) -> None:
        colleague = UserFactory(tenant=self.tenant)
        self.allow(VIEW, UPDATE, user=colleague)
        authenticate(self.client, colleague)

        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_the_files_endpoint_does_not_hand_it_out(self) -> None:
        file_id = self.job.result["result_file_id"]

        response = self.client.post(f"/api/v1/files/{file_id}:download")

        self.assertEqual(response.status_code, 404, response.content)

    def test_only_a_finished_label_job_has_a_file(self) -> None:
        for change in ({"status": "running"}, {"job_type": "import.assets"}):
            with self.subTest(change), tenant_context(self.tenant.id):
                stored = {field: getattr(self.job, field) for field in change}
                BackgroundJob.objects.filter(pk=self.job.pk).update(**change)
                response = self.client.get(self.url)
                BackgroundJob.objects.filter(pk=self.job.pk).update(**stored)
                self.assertEqual(response.status_code, 404)
        self.assertEqual(self.client.get(self.url).status_code, 200)
