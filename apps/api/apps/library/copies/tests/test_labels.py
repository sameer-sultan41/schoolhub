"""`POST /book-copies:labels` and the job behind it."""

from __future__ import annotations

import uuid
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.library import labels, tasks
from apps.library.labels import MAX_LABEL_COPIES
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    disable_feature,
    grant,
    make_campus,
    make_copy,
    make_title,
)
from core.jobs.models import JobStatus
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

LABELS = "/api/v1/book-copies:labels"
KEYS = ("library.book.view", "library.book.export")


class CopyLabelTestCase(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.storage = self.capture_storage()
        patcher = mock.patch.object(labels, "render_pdf", return_value=b"%PDF-stub")
        self.render_pdf = patcher.start()
        self.addCleanup(patcher.stop)
        self.title = make_title(self.tenant)

    def send(self, *copy_ids):
        return self.client.post(
            LABELS, {"copy_ids": [str(copy_id) for copy_id in copy_ids]}, format="json"
        )

    def printed_html(self, *copy_ids) -> str:
        job = self.finished_job(lambda: self.send(*copy_ids))
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual(self.storage.put.call_args.kwargs["data"], b"%PDF-stub")
        return self.render_pdf.call_args.args[0]


class CopyLabelTests(CopyLabelTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*KEYS)

    def test_label_escapes_title_html(self) -> None:
        title = make_title(self.tenant, title="<script>alert(1)</script>")
        copy = make_copy(title, accession_no="<b>1</b>", shelf_location='"><img src=x>')

        html = self.printed_html(copy.pk)

        for raw in ("<script>", "<b>1</b>", "<img src=x>"):
            with self.subTest(raw=raw):
                self.assertNotIn(raw, html)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", html)

    def test_code_is_the_barcode_or_else_the_accession_number(self) -> None:
        scanned = make_copy(self.title, accession_no="A-1", barcode="BC-1")
        numbered = make_copy(self.title, accession_no="A-2")

        with mock.patch.object(labels, "_qr_data_uri", return_value="data:,") as qr:
            self.printed_html(numbered.pk, scanned.pk)

        self.assertEqual([call.args[0] for call in qr.call_args_list], ["A-2", "BC-1"])

    def test_a_repeated_id_prints_one_label(self) -> None:
        copy = make_copy(self.title)

        html = self.printed_html(copy.pk, copy.pk)

        self.assertEqual(html.count('class="label"'), 1)

    def test_request_size_is_limited(self) -> None:
        ids = [uuid.uuid4() for _ in range(MAX_LABEL_COPIES + 1)]

        def issue(response) -> str:
            self.assertEqual(response.status_code, 400)
            self.assertEqual(self.field_errors(response), {"copy_ids"})
            return response.json()["error"]["details"][0]["issue"]

        # At the limit only the unknown ids are refused; one more is refused for its length.
        self.assertIn("not found", issue(self.send(*ids[:-1])))
        self.assertIn(str(MAX_LABEL_COPIES), issue(self.send(*ids)))
        issue(self.send())

    def test_queries_do_not_grow_with_the_copies(self) -> None:
        copies = [make_copy(make_title(self.tenant)) for _ in range(4)]

        def queries(count: int) -> int:
            with tenant_context(self.tenant.id), CaptureQueriesContext(connection) as captured:
                labels.render_labels_pdf(
                    copy_ids=[copy.pk for copy in copies[:count]], tenant_id=self.tenant.pk
                )
            return len(captured)

        self.assertEqual(queries(4), queries(1))

    def test_failure_shows_a_fixed_message(self) -> None:
        self.render_pdf.side_effect = RuntimeError("secret")
        copy = make_copy(self.title)

        with self.assertLogs("apps.library.tasks", level="ERROR"):
            job = self.finished_job(lambda: self.send(copy.pk))

        self.assertEqual((job.status, job.error), (JobStatus.FAILED, tasks.LABELS_FAILED))

    def test_job_is_sent_after_commit(self) -> None:
        copy = make_copy(self.title)

        job = assert_sent_on_commit(
            self,
            tasks.print_labels_task,
            lambda: self.send(copy.pk),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

        self.assertEqual(job.payload, {"copy_ids": [str(copy.pk)]})


class CopyLabelAccessTests(CopyLabelTestCase):
    def test_labels_need_the_export_key(self) -> None:
        self.allow("library.book.view", "library.book.update")
        copy = make_copy(self.title)

        self.assertEqual(self.send(copy.pk).status_code, 403)

        self.allow("library.book.export")
        self.assertEqual(self.send(copy.pk).status_code, 202)

    def test_module_off(self) -> None:
        self.allow(*KEYS)
        copy = make_copy(self.title)
        disable_feature(self.tenant, "module.library")

        response = self.send(copy.pk)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_copy_of_another_campus_is_refused_like_an_unknown_one(self) -> None:
        here, there = make_campus(self.tenant), make_campus(self.tenant)
        grant(self.user, *KEYS, scope=RecordScope.CAMPUS, scope_ref=here.pk)
        own, shared = make_copy(self.title, campus=here), make_copy(self.title)
        hidden = make_copy(self.title, campus=there)

        refused = [self.send(own.pk, hidden.pk), self.send(own.pk, uuid.uuid4())]

        self.assertEqual([response.status_code for response in refused], [400, 400])
        self.assertEqual(*(response.json()["error"]["details"] for response in refused))
        self.assertEqual(self.job_count(), 0)
        self.assertEqual(self.printed_html(own.pk, shared.pk).count('class="label"'), 2)
