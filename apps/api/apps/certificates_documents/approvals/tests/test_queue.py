"""`/certificate-approvals`: what waits for the caller, read with the approve key alone."""

from __future__ import annotations

import io
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY
from apps.certificates_documents.approvals.tests.base import (
    ANY,
    APPROVALS,
    ApprovalAPITestCase,
    role_step,
)
from apps.certificates_documents.documents.tests.base import DOCUMENTS, VIEW
from apps.certificates_documents.documents.tests.test_list_and_preview import PRESIGNER, RENDER_PDF
from apps.certificates_documents.models import DocumentStatus
from core.documents.tests.test_pdf import EMBEDDED_IMAGE, PNG
from core.files.tests.factories import FileFactory
from core.tenancy.context import tenant_context


class QueueTests(ApprovalAPITestCase):
    def ids(self, user, **query) -> list[str]:
        return [row["id"] for row in self.queue(user, **query)]

    def test_approver_without_view_key_can_open_queue_item(self) -> None:
        approver = self.approver()
        document = self.pending(template=self.template())
        client = self.bearer_client(approver)

        self.assertEqual(client.get(f"{DOCUMENTS}/{document.pk}").status_code, 403)
        self.assertEqual(self.ids(approver), [str(document.pk)])
        data = self.assert_ok(client.get(f"{APPROVALS}/{document.pk}"))
        self.assertEqual(data["merge_data"], {"student.full_name": "Ayesha Khan"})
        self.assertEqual([step["level"] for step in data["approvals"]], [1])
        with mock.patch(RENDER_PDF, return_value=b"%PDF-") as render_pdf:
            preview = client.get(f"{APPROVALS}/{document.pk}:preview")
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview["Content-Type"], "application/pdf")
        self.assertIn("Draft, not issued", render_pdf.call_args.args[0])

    def test_a_document_is_listed_only_while_its_current_step_is_the_callers(self) -> None:
        first, first_role = self.approver_and_role()
        second, second_role = self.approver_and_role()
        document = self.pending(role_step(first_role), role_step(second_role))

        self.assertEqual(self.ids(first), [str(document.pk)])
        self.assertEqual(self.ids(second), [])
        response = self.bearer_client(second).get(f"{APPROVALS}/{document.pk}")
        self.assertEqual(response.status_code, 404)

        self.assert_ok(self.approve(document, first))

        self.assertEqual(self.ids(first), [])
        (row,) = self.queue(second)
        self.assertEqual((row["id"], row["current_level"]), (str(document.pk), 2))
        self.assertEqual(row["level_count"], 2)

    def test_preparers_and_the_subject_never_see_their_own_document(self) -> None:
        approver, subject = self.approver(), self.approver()
        self.allow(APPROVE_KEY)
        with tenant_context(self.tenant.id):
            self.staff.user_id = subject.pk
            self.staff.save(update_fields=["user_id", "updated_at"])
        document = self.pending_letter()

        self.assertEqual(self.ids(approver), [str(document.pk)])
        self.assertEqual(self.ids(self.user), [])
        self.assertEqual(self.ids(subject), [])

    def test_only_waiting_documents_are_listed_oldest_first(self) -> None:
        approver = self.approver(VIEW)
        for state in set(DocumentStatus.values) - {DocumentStatus.PENDING_APPROVAL}:
            self.document(status=state)
        older, newer = self.pending(), self.pending()

        self.assertEqual(self.ids(approver), [str(older.pk), str(newer.pk)])
        template_id = newer.document_template_id
        self.assertEqual(self.ids(approver, document_template_id=template_id), [str(newer.pk)])

    def test_a_reassigned_step_leaves_the_other_approvers_queues(self) -> None:
        chosen, other = self.approver(), self.approver()
        document = self.pending()
        self.assertEqual(self.ids(other), [str(document.pk)])

        self.assert_ok(self.reassign(document, chosen))

        self.assertEqual(self.ids(other), [])
        self.assertEqual(self.ids(chosen), [str(document.pk)])

    def test_a_row_leaves_out_the_printed_values(self) -> None:
        approver = self.approver()
        self.pending()

        (row,) = self.queue(approver)

        for name in ("merge_data", "preparer_ids", "approvals"):
            self.assertNotIn(name, row)

    def test_the_queue_needs_the_approve_key(self) -> None:
        self.approver()
        document = self.pending()

        for path in (APPROVALS, f"{APPROVALS}/{document.pk}", f"{APPROVALS}/{document.pk}:preview"):
            with self.subTest(path):
                self.assertEqual(self.client.get(path).status_code, 403)

    def test_the_queue_costs_the_same_however_long_it_is(self) -> None:
        approver = self.approver()
        self.approver()
        self.pending(ANY, ANY)
        self.queue(approver)  # fills the permission and feature caches
        one = self.queries_of_the_queue(approver, rows=1)
        for _ in range(4):
            self.pending(ANY, ANY)

        self.assertEqual(self.queries_of_the_queue(approver, rows=5), one)

    def queries_of_the_queue(self, approver, *, rows: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.queue(approver)), rows)
        return len(queries)


class SignatureTests(ApprovalAPITestCase):
    def signed_preview(self, *keys: str) -> bytes:
        approver = self.approver(*keys)
        with tenant_context(self.tenant.id):
            signature = FileFactory(tenant=self.tenant, purpose="certificates.signature")
        signatory = {
            "title": "Principal",
            "name_source": "fixed",
            "name": "Omar Shah",
            "signature_file_id": str(signature.pk),
        }
        document = self.pending(template=self.template(signatory_config=[signatory]))
        with mock.patch(PRESIGNER) as presigner:
            presigner.return_value.open.side_effect = lambda *, storage_key: io.BytesIO(PNG)
            response = self.bearer_client(approver).get(f"{APPROVALS}/{document.pk}:preview")
        self.assertEqual(response.status_code, 200)
        return response.content

    def test_an_approver_gets_a_placeholder_for_the_signature(self) -> None:
        self.assertNotIn(EMBEDDED_IMAGE, self.signed_preview())

    def test_an_approver_who_edits_templates_sees_the_signature(self) -> None:
        self.assertIn(EMBEDDED_IMAGE, self.signed_preview("certificates.template.update"))
