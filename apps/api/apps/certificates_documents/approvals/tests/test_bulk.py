"""Approving many documents in one request, each decided on its own."""

from __future__ import annotations

import uuid
from unittest import mock

from django.db import DataError, connection, transaction
from django.test.utils import CaptureQueriesContext

from apps.certificates_documents.approvals import services, steps
from apps.certificates_documents.approvals.eligibility import APPROVE_KEY, PREPARED_IT
from apps.certificates_documents.approvals.services import MOVED_ON, NOT_DECIDED
from apps.certificates_documents.approvals.tests.base import ANY, ApprovalAPITestCase
from apps.certificates_documents.bulk.outcomes import BULK_MAX
from apps.certificates_documents.documents import viewset
from apps.certificates_documents.documents.tests.base import DOCUMENTS, PREPARER_KEYS
from apps.certificates_documents.models import ApprovalStepDecision, DocumentStatus
from apps.certificates_documents.tests.factories import UserFactory
from core.audit.models import AuditLog
from core.rbac.models import UserRole
from core.tenancy.context import tenant_context

MARKER = "Ayesha Khan 42101"
APPROVED = ApprovalStepDecision.APPROVED


def fail_in_the_database() -> None:
    """A database error that quotes a value, as a constraint error quotes the row."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT %s::int", [MARKER])


def failing_for(bad, real):
    """``real``, whose first argument is a document, with a database error for ``bad``."""

    def call(document, *args):
        if document.pk == bad.pk:
            fail_in_the_database()
        return real(document, *args)

    return call


class BulkApproveTests(ApprovalAPITestCase):
    def bulk(self, user, *ids, **body):
        items = [{"id": str(pk), "level": 1} for pk in ids]
        return self.bulk_items(user, items, **body)

    def bulk_items(self, user, items: list[dict], **body):
        return self.bearer_client(user).post(
            f"{DOCUMENTS}:bulk-approve", {"items": items, **body}, format="json"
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

        # The first level sent counts; the second would be refused.
        items = [{"id": str(document.pk), "level": level} for level in (1, 2)]
        rows = self.assert_ok(self.bulk_items(approver, items))["results"]

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["outcome"], DocumentStatus.PENDING_APPROVAL)
        with tenant_context(self.tenant.id):
            logs = AuditLog.objects.filter(action="approve", resource_id=document.pk)
            self.assertEqual(logs.count(), 1)

    def test_a_stale_step_is_refused_on_its_own(self) -> None:
        approver, first = self.approver(), self.approver()
        moved, fresh = self.pending(ANY, ANY), self.pending()
        self.assert_ok(self.approve(moved, first))

        stale, approved = self.results(approver, moved.pk, fresh.pk)

        self.assertEqual((stale["outcome"], stale["code"]), ("refused", "conflict"))
        self.assertEqual(stale["message"], MOVED_ON)
        self.assertEqual(approved["outcome"], DocumentStatus.APPROVED)
        self.assertEqual(self.decisions(moved), [APPROVED, ApprovalStepDecision.PENDING])

    def test_every_item_needs_its_step(self) -> None:
        approver = self.approver()
        document = self.pending()

        response = self.bulk_items(approver, [{"id": str(document.pk)}])

        self.assertEqual(response.status_code, 400, response.json())
        self.assertEqual(self.decisions(document), [ApprovalStepDecision.PENDING])

    def test_a_failure_undoes_its_own_document_only(self) -> None:
        approver = self.approver()
        with self.assertRaisesMessage(DataError, MARKER), transaction.atomic():
            fail_in_the_database()
        # While the step is decided, and after `decide` has returned.
        for owner, name in ((steps, "advance"), (viewset, "decided_state")):
            with self.subTest(name):
                documents = sorted((self.pending() for _ in range(3)), key=lambda row: row.pk)
                first, bad, last = documents
                failing = failing_for(bad, getattr(owner, name))

                with (
                    mock.patch.object(owner, name, side_effect=failing),
                    self.assertLogs(services.logger, "ERROR") as logs,
                ):
                    rows = self.results(approver, *(row.pk for row in documents))

                approved = DocumentStatus.APPROVED
                self.assertEqual([row["outcome"] for row in rows], [approved, "failed", approved])
                self.assertEqual(rows[1]["message"], NOT_DECIDED)
                self.assertEqual(self.stored(bad.pk).status, DocumentStatus.PENDING_APPROVAL)
                self.assertEqual(self.decisions(bad), [ApprovalStepDecision.PENDING])
                for document in (first, last):
                    self.assertEqual(self.stored(document.pk).status, approved)
                # The output has the traceback too, if the record carries one.
                (line,) = logs.output
                self.assertIn(str(bad.pk), line)
                self.assertIn("DataError", line)
                self.assertNotIn(MARKER, line)

    def test_more_documents_need_no_more_approver_lookups(self) -> None:
        approver = self.approver()
        self.approver()
        documents = [self.pending(ANY, ANY) for _ in range(5)]
        self.results(approver, documents[0].pk)  # fills the permission and feature caches

        one = self.role_queries(approver, documents[1:2])

        self.assertGreater(one, 0)
        self.assertEqual(self.role_queries(approver, documents[2:]), one)

    def role_queries(self, approver, documents) -> int:
        """How many queries of one bulk approval read who holds which role."""
        with CaptureQueriesContext(connection) as queries:
            rows = self.results(approver, *(document.pk for document in documents))
        self.assertEqual({row["outcome"] for row in rows}, {DocumentStatus.PENDING_APPROVAL})
        return sum(UserRole._meta.db_table in query["sql"] for query in queries)

    def test_the_number_of_ids_is_limited(self) -> None:
        approver = self.approver()
        document = self.pending()
        others = [uuid.uuid4() for _ in range(BULK_MAX)]

        self.assertEqual(self.bulk(approver, document.pk, *others).status_code, 400)
        self.assertEqual(self.bulk(approver).status_code, 400)

        self.assertEqual(self.decisions(document), [ApprovalStepDecision.PENDING])
        rows = self.results(approver, document.pk, *others[:-1])
        self.assertEqual(len(rows), BULK_MAX)

    def test_it_needs_the_approve_key(self) -> None:
        self.approver()
        document = self.pending()
        user = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, user=user)

        self.assertEqual(self.bulk(user, document.pk).status_code, 403)
        self.allow(APPROVE_KEY, user=user)

        self.assertEqual(self.results(user, document.pk)[0]["outcome"], DocumentStatus.APPROVED)
