"""Approving many documents in one request, each decided on its own."""

from __future__ import annotations

import uuid
from unittest import mock

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY, PREPARED_IT
from apps.certificates_documents.approvals.services import BULK_APPROVE_MAX, NOT_DECIDED
from apps.certificates_documents.approvals.tests.base import ANY, ApprovalAPITestCase
from apps.certificates_documents.documents.tests.base import DOCUMENTS, PREPARER_KEYS
from apps.certificates_documents.models import ApprovalStepDecision, DocumentStatus
from apps.certificates_documents.tests.factories import UserFactory
from core.audit.models import AuditLog
from core.audit.services import record_audit
from core.tenancy.context import tenant_context

RECORD_AUDIT = "apps.certificates_documents.documents.viewset.record_audit"


class BulkApproveTests(ApprovalAPITestCase):
    def bulk(self, user, *ids, **body):
        return self.bearer_client(user).post(
            f"{DOCUMENTS}:bulk-approve", {"ids": [str(pk) for pk in ids], **body}, format="json"
        )

    def results(self, user, *ids, **body) -> list[dict]:
        return self.assert_ok(self.bulk(user, *ids, **body))["results"]

    def test_each_document_reports_its_own_outcome_in_the_order_sent(self) -> None:
        # Sees everything, and prepared one of the documents.
        approver = self.approver(*PREPARER_KEYS)
        self.approver()
        plain, two_steps = self.pending(), self.pending(ANY, ANY)
        mine = self.document()
        self.assert_ok(self.submit(mine, user=approver))
        unknown = uuid.uuid4()

        rows = self.results(approver, mine.pk, two_steps.pk, unknown, plain.pk, note="Checked")

        self.assertEqual(
            [(row["id"], row["outcome"]) for row in rows],
            [
                (str(mine.pk), "refused"),
                (str(two_steps.pk), DocumentStatus.PENDING_APPROVAL),
                (str(unknown), "not_found"),
                (str(plain.pk), DocumentStatus.APPROVED),
            ],
        )
        self.assertEqual(rows[0]["message"], PREPARED_IT)
        self.assertEqual(self.stored(mine.pk).status, DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(self.stored(plain.pk).status, DocumentStatus.APPROVED)
        self.assertEqual(self.steps(two_steps)[0].note, "Checked")

    def test_an_id_the_caller_cannot_see_reads_as_an_unknown_one(self) -> None:
        approver = self.approver()
        hidden, unknown = self.document(), uuid.uuid4()

        rows = self.results(approver, hidden.pk, unknown)

        self.assertEqual([row.pop("id") for row in rows], [str(hidden.pk), str(unknown)])
        self.assertEqual(rows[0], rows[1])
        self.assertEqual(rows[0]["outcome"], "not_found")

    def test_a_repeated_id_is_handled_once(self) -> None:
        approver = self.approver()
        self.approver()
        document = self.pending(ANY, ANY)

        rows = self.results(approver, document.pk, document.pk)

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["outcome"], DocumentStatus.PENDING_APPROVAL)
        with tenant_context(self.tenant.id):
            logs = AuditLog.objects.filter(action="approve", resource_id=document.pk)
            self.assertEqual(logs.count(), 1)

    def test_a_failure_undoes_its_own_document_only(self) -> None:
        approver = self.approver()
        good, bad = self.pending(), self.pending()

        def fail_for_bad(request, action, document, **states):
            if document.pk == bad.pk:
                raise RuntimeError("no audit row")
            return record_audit(request, action, document, **states)

        with (
            mock.patch(RECORD_AUDIT, side_effect=fail_for_bad),
            self.assertLogs("apps.certificates_documents.approvals.services", "ERROR"),
        ):
            rows = {row["id"]: row for row in self.results(approver, bad.pk, good.pk)}

        self.assertEqual(rows[str(bad.pk)]["outcome"], "failed")
        self.assertEqual(rows[str(bad.pk)]["message"], NOT_DECIDED)
        self.assertEqual(self.stored(bad.pk).status, DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(self.decisions(bad), [ApprovalStepDecision.PENDING])
        self.assertEqual(rows[str(good.pk)]["outcome"], DocumentStatus.APPROVED)
        self.assertEqual(self.stored(good.pk).status, DocumentStatus.APPROVED)

    def test_the_number_of_ids_is_limited(self) -> None:
        approver = self.approver()
        document = self.pending()
        others = [uuid.uuid4() for _ in range(BULK_APPROVE_MAX)]

        self.assertEqual(self.bulk(approver, document.pk, *others).status_code, 400)
        self.assertEqual(self.bulk(approver).status_code, 400)

        self.assertEqual(self.decisions(document), [ApprovalStepDecision.PENDING])
        rows = self.results(approver, document.pk, *others[:-1])
        self.assertEqual(len(rows), BULK_APPROVE_MAX)

    def test_it_needs_the_approve_key(self) -> None:
        self.approver()
        document = self.pending()
        user = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, user=user)

        self.assertEqual(self.bulk(user, document.pk).status_code, 403)
        self.allow(APPROVE_KEY, user=user)

        self.assertEqual(self.results(user, document.pk)[0]["outcome"], DocumentStatus.APPROVED)
