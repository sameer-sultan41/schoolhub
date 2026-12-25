"""Submitting a draft: what is checked, frozen and copied, and who it goes to."""

from __future__ import annotations

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.certificates_documents.approvals.services import NOBODY_CAN_APPROVE, NOT_A_DRAFT
from apps.certificates_documents.approvals.tests.base import (
    ANY,
    ApprovalAPITestCase,
    role_step,
)
from apps.certificates_documents.documents.tests.base import PREPARER_KEYS, VIEW, field
from apps.certificates_documents.models import (
    ApprovalStepDecision,
    DocumentStatus,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.tests.factories import (
    CampusFactory,
    UserFactory,
    configure_certificates,
    grant,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

PENDING, APPROVED = ApprovalStepDecision.PENDING, ApprovalStepDecision.APPROVED


class SubmitTests(ApprovalAPITestCase):
    def test_a_submission_waits_for_its_first_step(self) -> None:
        self.approver()
        document = self.document()

        data = self.assert_ok(self.submit(document))

        self.assertEqual(data["status"], DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(data["merge_data"], {"student.full_name": "Ayesha Khan"})
        self.assertEqual([step["decision"] for step in data["approvals"]], [PENDING])
        self.assertIsNone(data["approved_at"])

    def test_submission_with_no_eligible_approver_is_refused(self) -> None:
        # The submitter holds the key, but prepared the document.
        self.allow("certificates.certificate.approve")
        document = self.document()

        self.assert_refused_because(self.submit(document), "status", NOBODY_CAN_APPROVE)

        stored = self.stored(document.pk)
        self.assertEqual(stored.status, DocumentStatus.DRAFT)
        self.assertEqual(stored.preparer_ids, [])
        self.assertEqual(stored.merge_data, {})
        self.assertEqual(self.steps(document), [])

    def test_only_a_draft_can_be_submitted(self) -> None:
        self.approver()
        for state in set(DocumentStatus.values) - {DocumentStatus.DRAFT}:
            with self.subTest(status=state):
                document = self.document(status=state)

                self.assert_refused_because(self.submit(document), "status", NOT_A_DRAFT)
                self.assertEqual(self.stored(document.pk).status, state)

    def test_a_template_deactivated_since_the_draft_is_refused(self) -> None:
        self.approver()
        document = self.document(self.template(status=TemplateStatus.DEACTIVATED))

        self.assert_refused(self.submit(document), "document_template_id")

        self.assertEqual(self.stored(document.pk).status, DocumentStatus.DRAFT)

    def test_a_student_who_is_enrolled_again_since_the_draft_is_refused(self) -> None:
        self.approver()
        # Drafted while the student had left; the enrolment is active again now.
        document = self.document(self.template(category=TemplateCategory.TRANSFER_CERTIFICATE))

        self.assert_refused(self.submit(document), "student_id")

        self.assertEqual(self.stored(document.pk).status, DocumentStatus.DRAFT)

    def test_every_missing_field_of_a_portal_request_is_named(self) -> None:
        self.approver()
        template = self.template(field("manual.conduct"), field("manual.remarks"))
        document = self.document(template, requested_in_portal=True)

        response = self.submit(document)

        self.assertEqual(response.status_code, 422, response.json())
        body = str(response.json())
        self.assertIn("manual.conduct", body)
        self.assertIn("manual.remarks", body)
        self.assertEqual(self.stored(document.pk).status, DocumentStatus.DRAFT)

    def test_typed_values_survive_and_the_record_is_read_again(self) -> None:
        self.approver()
        template = self.template(field("student.full_name"), field("manual.conduct"))
        document = self.document(
            template, merge_data={"student.full_name": "Old Name", "manual.conduct": "Good"}
        )

        self.assert_ok(self.submit(document))

        self.assertEqual(
            self.stored(document.pk).merge_data,
            {"student.full_name": "Ayesha Khan", "manual.conduct": "Good"},
        )

    def test_record_change_after_submit_does_not_change_snapshot(self) -> None:
        approver = self.approver()
        document = self.pending()
        with tenant_context(self.tenant.id):
            self.student.first_name = "Renamed"
            self.student.save(update_fields=["first_name", "updated_at"])

        data = self.assert_ok(self.approve(document, approver))

        self.assertEqual(data["merge_data"], {"student.full_name": "Ayesha Khan"})
        self.assertEqual(self.stored(document.pk).merge_data, {"student.full_name": "Ayesha Khan"})

    def test_a_submitted_document_cannot_be_edited(self) -> None:
        self.approver()
        document = self.pending()

        self.assertEqual(self.edit(document, {"purpose": "Visa"}).status_code, 422)

        self.assertEqual(self.stored(document.pk).purpose, "")

    def test_the_submitter_becomes_a_preparer(self) -> None:
        self.approver()
        colleague = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, user=colleague)
        document = self.document(preparer_ids=[self.user.pk])

        self.assert_ok(self.submit(document, user=colleague))

        self.assertEqual(self.stored(document.pk).preparer_ids, [self.user.pk, colleague.pk])

    def test_the_schools_chain_is_used_when_the_template_has_none(self) -> None:
        self.approver()
        _, role = self.approver_and_role()
        configure_certificates(self.tenant, default_approval_chain=[role_step(role), ANY])

        document = self.pending()

        self.assertEqual([step.step_kind for step in self.steps(document)], ["role", "any"])

    def test_template_chain_edit_does_not_change_pending_document(self) -> None:
        first, second = self.approver(), self.approver()
        template = self.template(approval_chain=[ANY, ANY])
        document = self.pending(template=template)
        with tenant_context(self.tenant.id):
            template.approval_chain = [ANY]
            template.save(update_fields=["approval_chain", "updated_at"])

        data = self.assert_ok(self.approve(document, first))

        self.assertEqual(data["status"], DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(self.decisions(document), [APPROVED, PENDING])
        data = self.assert_ok(self.approve(document, second))
        self.assertEqual(data["status"], DocumentStatus.APPROVED)

    def test_auto_approved_bonafide_has_no_approver(self) -> None:
        document = self.document(self.template(requires_approval=False))

        data = self.assert_ok(self.submit(document))

        self.assertEqual(data["status"], DocumentStatus.APPROVED)
        stored = self.stored(document.pk)
        self.assertIsNone(stored.approved_by)
        self.assertIsNotNone(stored.approved_at)
        self.assertEqual(self.steps(document), [])

    def test_only_a_bonafide_can_skip_approval(self) -> None:
        self.approver()
        # The template endpoints refuse this pair, so only a stored row can hold it.
        template = self.template(
            requires_approval=False, category=TemplateCategory.CHARACTER_CERTIFICATE
        )

        document = self.pending(template=template)

        self.assertEqual(self.decisions(document), [PENDING])

    def test_the_audit_row_holds_no_merge_values(self) -> None:
        self.approver()
        document = self.pending()

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="submit", resource_id=document.pk)
        self.assertEqual(log.before["status"], DocumentStatus.DRAFT)
        self.assertEqual(log.after["status"], DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(log.after["steps"], 1)
        self.assertEqual(log.after["skipped_levels"], [])
        self.assertNotIn("Ayesha", str(log.after))

    def test_the_audit_row_names_the_levels_skipped_at_once(self) -> None:
        self.approver()
        role = grant(UserFactory(tenant=self.tenant), VIEW)  # no approve key
        document = self.pending(role_step(role), ANY)

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="submit", resource_id=document.pk)
        self.assertEqual(log.after["steps"], 2)
        self.assertEqual(log.after["skipped_levels"], [1])

    def test_more_approvers_need_no_more_queries(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        # Last by name, so a search one by one would pass everybody else first.
        last = self.approver()
        last.first_name = "Zed"
        last.save(update_fields=["first_name"])
        self.approver(scope=RecordScope.CAMPUS, scope_ref=elsewhere.pk)
        few = self.queries_of_a_submission()
        for _ in range(4):
            self.approver(scope=RecordScope.CAMPUS, scope_ref=elsewhere.pk)

        self.assertEqual(self.queries_of_a_submission(), few)

    def queries_of_a_submission(self) -> int:
        self.pending()  # fills the permission and feature caches
        document = self.document()
        with CaptureQueriesContext(connection) as queries:
            self.assert_ok(self.submit(document))
        return len(queries)

    def test_submitting_needs_the_generate_key(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        self.allow("certificates.document.view", user=reader)
        self.approver()
        document = self.document()

        self.assertEqual(self.submit(document, user=reader).status_code, 403)

        self.assertEqual(self.stored(document.pk).status, DocumentStatus.DRAFT)
