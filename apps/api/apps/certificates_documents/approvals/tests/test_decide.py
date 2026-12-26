"""Approving, rejecting and cancelling: who may, what is refused and what is written."""

from __future__ import annotations

import uuid

from apps.certificates_documents.approvals.eligibility import (
    ALREADY_DECIDED,
    APPROVE_KEY,
    OWN_DOCUMENT,
    PREPARED_IT,
)
from apps.certificates_documents.approvals.services import MAX_NOTE_LENGTH, REJECTED_NOTE
from apps.certificates_documents.approvals.tests.base import ANY, APPROVALS, ApprovalAPITestCase
from apps.certificates_documents.documents.services import CANCELLED_NOTE
from apps.certificates_documents.documents.tests.base import DOCUMENTS, PREPARER_KEYS, VIEW
from apps.certificates_documents.models import ApprovalStepDecision, DocumentStatus
from apps.certificates_documents.tests.factories import UserFactory, disable_feature
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context

PENDING, APPROVED = ApprovalStepDecision.PENDING, ApprovalStepDecision.APPROVED
REJECTED, SKIPPED = ApprovalStepDecision.REJECTED, ApprovalStepDecision.SKIPPED


class ApproveTests(ApprovalAPITestCase):
    def test_each_step_is_decided_by_one_person_and_the_last_approves(self) -> None:
        first, second = self.approver(), self.approver()
        document = self.pending(ANY, ANY)

        data = self.assert_ok(self.approve(document, first, note="Checked"))
        self.assertEqual(data["status"], DocumentStatus.PENDING_APPROVAL)
        self.assertIsNone(data["approved_by"])
        data = self.assert_ok(self.approve(document, second))

        self.assertEqual(data["status"], DocumentStatus.APPROVED)
        stored = self.stored(document.pk)
        self.assertEqual(stored.approved_by, second.pk)
        self.assertIsNotNone(stored.approved_at)
        steps = self.steps(document)
        self.assertEqual([step.approver_id for step in steps], [first.pk, second.pk])
        self.assertEqual([step.note for step in steps], ["Checked", ""])
        self.assertTrue(all(step.decided_at for step in steps))

    def test_one_person_cannot_decide_two_steps(self) -> None:
        first = self.approver(VIEW)
        self.approver()
        document = self.pending(ANY, ANY)
        self.assert_ok(self.approve(document, first))

        self.assert_refused_because(self.approve(document, first), "status", ALREADY_DECIDED)

        self.assertEqual(self.decisions(document), [APPROVED, PENDING])

    def test_every_past_editor_is_refused(self) -> None:
        self.approver()
        creator, editor = UserFactory(tenant=self.tenant), UserFactory(tenant=self.tenant)
        for user in (creator, editor, self.user):
            self.allow(*PREPARER_KEYS, APPROVE_KEY, user=user)
        created = self.create(self.template(), client=self.bearer_client(creator))
        document = self.stored(created.json()["data"]["id"])
        edited = self.edit(document, {"purpose": "Visa"}, client=self.bearer_client(editor))
        self.assertEqual(edited.status_code, 200, edited.json())
        self.assert_ok(self.submit(document))

        for name, user in (("creator", creator), ("editor", editor), ("submitter", self.user)):
            with self.subTest(name):
                self.assert_refused_because(self.approve(document, user), "status", PREPARED_IT)
                self.assert_refused_because(self.reject(document, user), "status", PREPARED_IT)
        self.assertEqual(self.decisions(document), [PENDING])

    def test_staff_subject_cannot_approve_own_letter(self) -> None:
        self.approver()
        subject = self.approver(VIEW)
        with tenant_context(self.tenant.id):
            self.staff.user_id = subject.pk
            self.staff.save(update_fields=["user_id", "updated_at"])
        document = self.pending_letter()

        self.assert_refused_because(self.approve(document, subject), "status", OWN_DOCUMENT)

        self.assertEqual(self.decisions(document), [PENDING])

    def test_visible_but_ineligible_is_422_with_reason(self) -> None:
        self.approver()
        self.allow(APPROVE_KEY)
        document = self.pending()

        self.assert_refused_because(self.approve(document, self.user), "status", PREPARED_IT)

    def test_invisible_document_is_404_on_approve(self) -> None:
        first, second = self.approver(), self.approver()
        document = self.pending(ANY, ANY)
        self.assert_ok(self.approve(document, first))

        # The first approver has no view key, and nothing left to decide here.
        self.assertEqual(self.approve(document, first).status_code, 404)
        self.assertEqual(self.reject(document, first).status_code, 404)

        self.assertEqual(self.decisions(document), [APPROVED, PENDING])
        self.assert_ok(self.approve(document, second))

    def test_a_document_that_is_not_waiting_cannot_be_decided(self) -> None:
        approver = self.approver(VIEW)
        for state in set(DocumentStatus.values) - {DocumentStatus.PENDING_APPROVAL}:
            with self.subTest(status=state):
                document = self.document(status=state)

                self.assert_refused(self.approve(document, approver), "status")
                self.assert_refused(self.reject(document, approver), "status")
                self.assertEqual(self.stored(document.pk).status, state)

    def test_a_decision_on_a_step_the_document_has_left_is_409(self) -> None:
        first, second = self.approver(), self.approver()
        document = self.pending(ANY, ANY)
        self.assert_ok(self.approve(document, first))

        # `second` may decide step 2, but still sees step 1.
        self.assert_moved_on(self.approve(document, second, level=1))
        self.assert_moved_on(self.reject(document, second, level=1))

        self.assertEqual(self.stored(document.pk).status, DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(self.decisions(document), [APPROVED, PENDING])
        self.assert_ok(self.approve(document, second, level=2))

    def test_a_decision_without_its_step_is_refused(self) -> None:
        approver = self.approver()
        document = self.pending()

        for action, body in (("approve", {}), ("reject", {"reason": "Wrong name."})):
            with self.subTest(action):
                response = self.act(action, document, user=approver, **body)
                self.assertEqual(response.status_code, 400, response.json())
        self.assertEqual(self.decisions(document), [PENDING])

    def test_deciding_needs_the_approve_key(self) -> None:
        self.approver()
        reader = UserFactory(tenant=self.tenant)
        self.allow(VIEW, user=reader)
        document = self.pending()

        self.assertEqual(self.approve(document, reader).status_code, 403)
        self.assertEqual(self.reject(document, reader).status_code, 403)

        self.assertEqual(self.decisions(document), [PENDING])

    def test_the_audit_row_says_a_note_was_given_and_not_the_note(self) -> None:
        approver = self.approver()
        document = self.pending()
        self.assert_ok(self.approve(document, approver, note="Paid in cash"))

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="approve", resource_id=document.pk)
        self.assertEqual(log.before["status"], DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(log.after["status"], DocumentStatus.APPROVED)
        self.assertEqual(log.after["level"], 1)
        self.assertEqual(log.after["decision"], APPROVED)
        self.assertIs(log.after["note_given"], True)
        self.assertNotIn("Paid in cash", str(log.after))
        self.assertNotIn("Ayesha", str(log.after))

    def test_the_module_flag_closes_every_new_route(self) -> None:
        approver = self.approver()
        self.allow(APPROVE_KEY)
        document = self.pending()
        items = {"items": [{"id": str(document.pk), "level": 1}]}
        disable_feature(self.tenant, "module.certificates")

        for name, response in (
            ("submit", self.submit(document)),
            ("approve", self.approve(document, approver)),
            ("reject", self.reject(document, approver)),
            ("reassign", self.reassign(document, approver)),
            ("bulk", self.client.post(f"{DOCUMENTS}:bulk-approve", items, format="json")),
            ("approvers", self.client.get(f"{DOCUMENTS}/{document.pk}/eligible-approvers")),
            ("queue", self.client.get(APPROVALS)),
            ("queue item", self.client.get(f"{APPROVALS}/{document.pk}")),
            ("queue preview", self.client.get(f"{APPROVALS}/{document.pk}:preview")),
        ):
            with self.subTest(name):
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")


class RejectTests(ApprovalAPITestCase):
    def test_a_rejection_is_final_and_closes_the_steps_left(self) -> None:
        first, second = self.approver(), self.approver(VIEW)
        document = self.pending(ANY, ANY)

        data = self.assert_ok(self.reject(document, first, "Wrong name."))

        self.assertEqual(data["status"], DocumentStatus.REJECTED)
        self.assertEqual([step["is_closed"] for step in data["approvals"]], [False, True])
        stored = self.stored(document.pk)
        self.assertEqual(stored.rejection_reason, "Wrong name.")
        self.assertIsNone(stored.approved_by)
        rejected, closed = self.steps(document)
        self.assertEqual((rejected.decision, rejected.note), (REJECTED, "Wrong name."))
        self.assertEqual((closed.decision, closed.note), (SKIPPED, REJECTED_NOTE))
        self.assert_refused(self.approve(document, second), "status")
        self.assert_refused(self.submit(document), "status")

    def test_a_rejection_needs_a_reason(self) -> None:
        approver = self.approver()
        document = self.pending()

        for name, body in (
            ("missing", {"level": 1}),
            ("blank", {"level": 1, "reason": "  "}),
            ("too long", {"level": 1, "reason": "x" * (MAX_NOTE_LENGTH + 1)}),
        ):
            with self.subTest(name):
                response = self.act("reject", document, user=approver, **body)
                self.assertEqual(response.status_code, 400, response.json())
        self.assertEqual(self.decisions(document), [PENDING])

    def test_the_audit_row_leaves_out_the_reason_and_the_steps_only_closed(self) -> None:
        approver = self.approver()
        document = self.pending(ANY, ANY)
        self.assert_ok(self.reject(document, approver, "Unpaid fines"))

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="reject", resource_id=document.pk)
        self.assertEqual(log.after["decision"], REJECTED)
        self.assertIs(log.after["note_given"], True)
        self.assertNotIn("Unpaid fines", str(log.after))
        self.assertEqual(self.decisions(document), [REJECTED, SKIPPED])
        self.assertEqual(log.after["skipped_levels"], [])


class CancelTests(ApprovalAPITestCase):
    def test_pending_document_can_be_cancelled_when_no_approver_is_left(self) -> None:
        only = self.approver()
        document = self.pending(ANY, ANY)
        self.deactivate(only)

        response = self.cancel(document, reason="Nobody can approve it.")

        data = self.assert_ok(response)
        self.assertEqual(data["status"], DocumentStatus.CANCELLED)
        self.assertEqual([step["is_closed"] for step in data["approvals"]], [True, True])
        self.assertEqual(self.decisions(document), [SKIPPED, SKIPPED])
        self.assertEqual({step.note for step in self.steps(document)}, {CANCELLED_NOTE})

    def test_cancel_after_submit_requires_reason(self) -> None:
        self.approver()
        document = self.pending()

        self.assert_refused(self.cancel(document), "reason")

        self.assertEqual(self.stored(document.pk).status, DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(self.decisions(document), [PENDING])

    def test_a_cancelled_document_leaves_the_queue(self) -> None:
        approver = self.approver()
        document = self.pending()
        self.assertEqual([row["id"] for row in self.queue(approver)], [str(document.pk)])

        self.assert_ok(self.cancel(document, reason="Not needed."))

        self.assertEqual(self.queue(approver), [])


class UnknownDocumentTests(ApprovalAPITestCase):
    def test_an_unknown_id_is_404_on_every_action(self) -> None:
        approver = self.approver()
        missing = self.document()
        missing.pk = uuid.uuid4()

        for name, response in (
            ("submit", self.submit(missing)),
            ("approve", self.approve(missing, approver)),
            ("reject", self.reject(missing, approver)),
            ("reassign", self.reassign(missing, approver)),
        ):
            with self.subTest(name):
                self.assertEqual(response.status_code, 404)
