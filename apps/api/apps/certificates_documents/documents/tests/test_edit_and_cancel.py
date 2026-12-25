"""`PATCH /generated-documents/{id}` and `:cancel`."""

from __future__ import annotations

from apps.certificates_documents.documents.serializers import MAX_CANCEL_REASON_LENGTH
from apps.certificates_documents.documents.tests.base import (
    PREPARER_KEYS,
    DocumentAPITestCase,
    field,
)
from apps.certificates_documents.models import DocumentStatus, TemplateStatus
from apps.certificates_documents.tests.factories import UserFactory
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class EditDraftTests(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS)
        template = self.template(
            field("student.full_name"),
            field("manual.conduct"),
            field("manual.remarks", required=False),
        )
        response = self.create(
            template, manual={"manual.conduct": "Good", "manual.remarks": "Prefect"}
        )
        self.draft = self.stored(response.json()["data"]["id"])

    def test_an_edit_changes_only_the_fields_it_names(self) -> None:
        response = self.edit(self.draft, {"manual": {"manual.conduct": "Very good"}})

        self.assertEqual(response.status_code, 200, response.json())
        values = {
            "student.full_name": "Ayesha Khan",
            "manual.conduct": "Very good",
            "manual.remarks": "Prefect",
        }
        self.assertEqual(response.json()["data"]["merge_data"], values)
        self.assertEqual(self.stored(self.draft.pk).merge_data, values)

    def test_a_blank_value_clears_an_optional_field_and_not_a_required_one(self) -> None:
        optional = self.edit(self.draft, {"manual": {"manual.remarks": ""}})
        required = self.edit(self.draft, {"manual": {"manual.conduct": " "}})

        self.assertEqual(optional.status_code, 200, optional.json())
        self.assert_refused(required, "manual.conduct")
        stored = self.stored(self.draft.pk).merge_data
        self.assertEqual((stored["manual.conduct"], stored["manual.remarks"]), ("Good", ""))

    def test_an_edit_reads_the_record_again(self) -> None:
        with tenant_context(self.tenant.id):
            self.student.last_name = "Malik"
            self.student.save(update_fields=["last_name", "updated_at"])

        response = self.edit(self.draft, {"purpose": "Bank account"})

        data = response.json()["data"]
        self.assertEqual(data["merge_data"]["student.full_name"], "Ayesha Malik")
        self.assertEqual(self.stored(self.draft.pk).purpose, "Bank account")

    def test_each_editor_becomes_a_preparer_once(self) -> None:
        colleague = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, user=colleague)

        for client in (self.bearer_client(colleague), self.bearer_client(colleague), None):
            response = self.edit(self.draft, {"purpose": "x"}, client=client)
            self.assertEqual(response.status_code, 200, response.json())

        document = self.stored(self.draft.pk)
        self.assertEqual(document.preparer_ids, [self.user.pk, colleague.pk])
        self.assertEqual(document.updated_by, self.user.pk)

    def test_the_audit_row_names_the_changed_fields_and_not_their_values(self) -> None:
        colleague = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, user=colleague)

        self.edit(
            self.draft,
            {"manual": {"manual.conduct": "Fair"}, "purpose": "Visa application"},
            client=self.bearer_client(colleague),
        )

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="update", resource_id=self.draft.pk)
        unchanged = {
            "status": DocumentStatus.DRAFT,
            "document_template_id": str(self.draft.document_template_id),
            "student_id": str(self.student.pk),
            "staff_id": None,
        }
        self.assertEqual(
            log.before,
            {**unchanged, "preparer_ids": [str(self.user.pk)], "purpose_given": False},
        )
        self.assertEqual(
            log.after,
            {
                **unchanged,
                "preparer_ids": [str(self.user.pk), str(colleague.pk)],
                "purpose_given": True,
                "changed_fields": ["manual.conduct"],
                "purpose_changed": True,
            },
        )

    def test_only_a_draft_can_be_edited(self) -> None:
        template = self.template()
        for state in DocumentStatus.values:
            with self.subTest(status=state):
                response = self.edit(self.document(template, status=state), {"purpose": "New"})

                if state == DocumentStatus.DRAFT:
                    self.assertEqual(response.status_code, 200, response.json())
                else:
                    self.assert_refused(response, "status")

    def test_a_draft_can_be_finished_after_its_template_was_superseded(self) -> None:
        draft = self.document(self.template(status=TemplateStatus.SUPERSEDED))

        self.assertEqual(self.edit(draft, {"purpose": "New"}).status_code, 200)

    def test_an_undeclared_or_too_long_value_is_refused(self) -> None:
        undeclared = self.edit(self.draft, {"manual": {"manual.rank": "1"}})
        too_long = self.edit(self.draft, {"purpose": "x" * 301})

        self.assert_refused(undeclared, "manual")
        self.assertEqual(too_long.status_code, 400, too_long.json())
        self.assertEqual(self.stored(self.draft.pk).merge_data, self.draft.merge_data)


class CancelTests(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS)
        self.shared_template = self.template()

    def test_a_draft_needs_no_reason(self) -> None:
        draft = self.document(self.shared_template)

        response = self.cancel(draft)

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(response.json()["data"]["status"], DocumentStatus.CANCELLED)
        stored = self.stored(draft.pk)
        self.assertEqual(stored.status, DocumentStatus.CANCELLED)
        self.assertEqual(stored.updated_by, self.user.pk)

    def test_a_submitted_document_needs_a_reason_which_is_kept(self) -> None:
        for state in (DocumentStatus.PENDING_APPROVAL, DocumentStatus.APPROVED):
            with self.subTest(status=state):
                document = self.document(self.shared_template, status=state)

                self.assert_refused(self.cancel(document), "reason")
                self.assert_refused(self.cancel(document, reason="  "), "reason")
                self.assertEqual(self.stored(document.pk).status, state)
                response = self.cancel(document, reason="Wrong student")

                self.assertEqual(response.status_code, 200, response.json())
                self.assertEqual(self.stored(document.pk).cancel_reason, "Wrong student")
                with tenant_context(self.tenant.id):
                    log = AuditLog.objects.get(action="cancel", resource_id=document.pk)
                self.assertEqual(log.before["status"], state)
                self.assertEqual(log.after["status"], DocumentStatus.CANCELLED)
                self.assertIs(log.after["reason_given"], True)

    def test_a_portal_request_needs_a_reason_unless_the_requester_cancels(self) -> None:
        requester = UserFactory(tenant=self.tenant)
        theirs = self.document(requested_in_portal=True, created_by=requester.pk)

        self.assert_refused(self.cancel(theirs), "reason")
        self.assertEqual(self.stored(theirs.pk).status, DocumentStatus.DRAFT)
        self.assertEqual(self.cancel(theirs, reason="Ask in person.").status_code, 200)

        own = self.document(requested_in_portal=True, created_by=self.user.pk)
        self.assertEqual(self.cancel(own).status_code, 200)

    def test_a_reason_has_a_length_limit(self) -> None:
        document = self.document()

        response = self.cancel(document, reason="x" * (MAX_CANCEL_REASON_LENGTH + 1))

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.field_errors(response), {"reason"})
        self.assertEqual(self.stored(document.pk).status, DocumentStatus.DRAFT)
        response = self.cancel(document, reason="x" * MAX_CANCEL_REASON_LENGTH)
        self.assertEqual(response.status_code, 200, response.json())

    def test_a_finished_document_cannot_be_cancelled(self) -> None:
        for state in (DocumentStatus.REJECTED, DocumentStatus.CANCELLED, DocumentStatus.ISSUED):
            with self.subTest(status=state):
                document = self.document(self.shared_template, status=state)

                self.assert_refused(self.cancel(document, reason="Mistake"), "status")
                self.assertEqual(self.stored(document.pk).status, state)
