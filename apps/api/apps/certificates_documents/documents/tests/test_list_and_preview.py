"""The list, its filters and search, and the draft PDF."""

from __future__ import annotations

import io
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.certificates_documents.documents.tests.base import (
    DOCUMENTS,
    PREPARER_KEYS,
    DocumentAPITestCase,
    field,
)
from apps.certificates_documents.models import DocumentStatus, SubjectType, TemplateCategory
from core.documents.tests.test_pdf import EMBEDDED_IMAGE, PNG
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context

PRESIGNER = "apps.certificates_documents.rendering.images.get_presigner"
RENDER_PDF = "apps.certificates_documents.documents.viewset.render_pdf"


class ListTests(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS)

    def listed(self, **query) -> list[str]:
        response = self.client.get(DOCUMENTS, query)
        self.assertEqual(response.status_code, 200, response.json())
        return [row["id"] for row in response.json()["data"]]

    def test_filters_and_search(self) -> None:
        student_template, staff_template = self.template(), self.staff_template()
        draft = self.document(student_template)
        cancelled = self.document(
            student_template, student=self.outsider(), status=DocumentStatus.CANCELLED
        )
        letter = self.document(staff_template, staff=self.staff)

        for query, expected in (
            ({"status": DocumentStatus.CANCELLED}, cancelled),
            ({"student_id": self.student.pk}, draft),
            ({"staff_id": self.staff.pk}, letter),
            ({"subject_type": SubjectType.STAFF}, letter),
            ({"category": TemplateCategory.STAFF_NOC}, letter),
            ({"document_template_id": staff_template.pk}, letter),
            ({"search": "Ayesha"}, draft),
            ({"search": self.staff.employee_number}, letter),
        ):
            with self.subTest(query=query):
                # Staff and student numbers share one test prefix, so both kinds could match.
                self.assertIn(str(expected.pk), self.listed(**query))
                if "search" not in query:
                    self.assertEqual(self.listed(**query), [str(expected.pk)])
        self.assertEqual(self.listed(search="Ayesha"), [str(draft.pk)])

    def test_a_row_leaves_out_the_printed_values(self) -> None:
        document = self.document(merge_data={"student.full_name": "Ayesha Khan"})

        (row,) = self.client.get(DOCUMENTS).json()["data"]
        detail = self.client.get(f"{DOCUMENTS}/{document.pk}").json()["data"]

        self.assertNotIn("merge_data", row)
        self.assertNotIn("preparer_ids", row)
        self.assertEqual(row["subject_name"], "Ayesha Khan")
        self.assertEqual(detail["merge_data"], {"student.full_name": "Ayesha Khan"})

    def test_list_query_count_is_constant(self) -> None:
        self.document()
        self.listed()  # fills the permission and feature caches

        with CaptureQueriesContext(connection) as one:
            self.assertEqual(len(self.listed()), 1)
        for _ in range(3):
            self.document(student=self.outsider())
        self.document(self.staff_template(), staff=self.staff)
        with CaptureQueriesContext(connection) as several:
            self.assertEqual(len(self.listed()), 5)

        self.assertEqual(len(several), len(one))


class PreviewTests(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS)

    def html(self, document) -> str:
        with mock.patch(RENDER_PDF, return_value=b"%PDF-") as render_pdf:
            self.assertEqual(self.preview(document).status_code, 200)
        (html,) = render_pdf.call_args.args
        return html

    def test_the_preview_is_a_pdf_named_as_a_draft(self) -> None:
        response = self.preview(self.document(self.template(code="bonafide")))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertTrue(response.content.startswith(b"%PDF-"))
        self.assertEqual(response["Content-Disposition"], 'inline; filename="bonafide-draft.pdf"')

    def test_merge_value_with_markup_prints_as_text(self) -> None:
        with tenant_context(self.tenant.id):
            self.student.first_name = "<b>Ali</b>"
            self.student.save(update_fields=["first_name", "updated_at"])
        template = self.template(
            field("student.full_name"),
            field("manual.conduct"),
            body_html="<p>{{student.full_name}}: {{manual.conduct}}</p>",
        )
        created = self.create(template, manual={"manual.conduct": "<script>x</script>"})

        html = self.html(self.stored(created.json()["data"]["id"]))

        self.assertIn("&lt;b&gt;Ali&lt;/b&gt; Khan: &lt;script&gt;x&lt;/script&gt;", html)
        self.assertNotIn("<b>Ali", html)
        self.assertNotIn("<script>", html)

    def test_the_preview_prints_stored_values_and_todays_date_as_a_draft(self) -> None:
        template = self.template(body_html="<p>{{student.full_name}} on {{document.date}}</p>")
        document = self.document(template, merge_data={"student.full_name": "Stored Name"})

        html = self.html(document)

        self.assertIn(f"Stored Name on {self.tenant.local_date().isoformat()}", html)
        self.assertIn("Draft, not issued", html)

    def signed_preview(self) -> bytes:
        with tenant_context(self.tenant.id):
            signature = FileFactory(tenant=self.tenant, purpose="certificates.signature")
        signatory = {
            "title": "Principal",
            "name_source": "fixed",
            "name": "Omar Shah",
            "signature_file_id": str(signature.pk),
        }
        document = self.document(self.template(signatory_config=[signatory]))
        with mock.patch(PRESIGNER) as presigner:
            presigner.return_value.open.side_effect = lambda *, storage_key: io.BytesIO(PNG)
            response = self.preview(document)
        self.assertEqual(response.status_code, 200)
        return response.content

    def test_a_template_editor_sees_the_signature(self) -> None:
        self.allow("certificates.template.update")

        self.assertIn(EMBEDDED_IMAGE, self.signed_preview())

    def test_a_preparer_gets_a_placeholder_for_the_signature(self) -> None:
        self.assertNotIn(EMBEDDED_IMAGE, self.signed_preview())
