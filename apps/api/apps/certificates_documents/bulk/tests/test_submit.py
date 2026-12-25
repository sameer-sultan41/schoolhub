"""`:bulk-submit`: each draft is sent for approval on its own and reports its own outcome."""

from __future__ import annotations

import uuid
from unittest import mock

from apps.certificates_documents.approvals.services import NOT_A_DRAFT
from apps.certificates_documents.approvals.tests.base import ApprovalAPITestCase
from apps.certificates_documents.approvals.tests.test_bulk import MARKER, fail_in_the_database
from apps.certificates_documents.bulk import services, viewset
from apps.certificates_documents.bulk.outcomes import (
    BULK_MAX,
    FAILED,
    NOT_FOUND,
    REFUSED,
    SERVER_ERROR,
)
from apps.certificates_documents.bulk.services import NOT_SUBMITTED
from apps.certificates_documents.documents.tests.base import DOCUMENTS, GENERATE, VIEW
from apps.certificates_documents.models import DocumentStatus
from apps.certificates_documents.tests.factories import UserFactory

PENDING = DocumentStatus.PENDING_APPROVAL


class BulkSubmitTests(ApprovalAPITestCase):
    def post(self, *ids, user=None):
        return self.bearer_client(user).post(
            f"{DOCUMENTS}:bulk-submit", {"ids": [str(pk) for pk in ids]}, format="json"
        )

    def results(self, *ids, user=None) -> list[dict]:
        return self.assert_ok(self.post(*ids, user=user))["results"]

    def test_each_draft_reports_its_own_outcome_in_the_order_sent(self) -> None:
        self.approver()
        draft, sent = self.document(), self.pending()
        automatic = self.document(self.template(requires_approval=False))
        unknown = uuid.uuid4()

        rows = self.results(sent.pk, automatic.pk, unknown, draft.pk)

        self.assertEqual(
            rows,
            [
                {
                    "id": str(sent.pk),
                    "outcome": REFUSED,
                    "code": "domain_rule_violation",
                    "message": NOT_A_DRAFT,
                },
                self.row(automatic.pk, DocumentStatus.APPROVED),
                self.row(unknown, NOT_FOUND),
                self.row(draft.pk, PENDING),
            ],
        )
        self.assertEqual(self.stored(automatic.pk).status, DocumentStatus.APPROVED)
        self.assertEqual(self.stored(draft.pk).status, PENDING)
        self.assertEqual(len(self.steps(draft)), 1)

    def row(self, pk, outcome: str) -> dict:
        return {"id": str(pk), "outcome": outcome, "code": None, "message": None}

    def test_a_failure_undoes_its_own_document_only(self) -> None:
        self.approver()
        template = self.template()
        first, bad, last = (
            self.document(template, id=uuid.UUID(int=number)) for number in (1, 2, 3)
        )
        record = viewset.record_submitted

        def record_or_break(request, change) -> None:
            if change.before.pk == bad.pk:
                fail_in_the_database()
            record(request, change)

        with (
            mock.patch.object(viewset, "record_submitted", side_effect=record_or_break),
            self.assertLogs(services.logger, "ERROR") as logs,
        ):
            rows = self.results(first.pk, bad.pk, last.pk)

        self.assertEqual([row["outcome"] for row in rows], [PENDING, FAILED, PENDING])
        self.assertEqual((rows[1]["code"], rows[1]["message"]), (SERVER_ERROR, NOT_SUBMITTED))
        self.assertEqual(self.stored(bad.pk).status, DocumentStatus.DRAFT)
        self.assertEqual(self.steps(bad), [])
        for document in (first, last):
            self.assertEqual(self.stored(document.pk).status, PENDING)
        (line,) = logs.output
        self.assertIn(str(bad.pk), line)
        self.assertIn("DataError", line)
        self.assertNotIn(MARKER, line)

    def test_an_id_the_caller_cannot_see_reads_as_an_unknown_one(self) -> None:
        self.approver()
        user, _ = self.class_teacher()
        hidden, unknown = self.document(student=self.outsider()), uuid.uuid4()

        rows = self.results(hidden.pk, unknown, user=user)

        self.assertEqual(rows, [self.row(hidden.pk, NOT_FOUND), self.row(unknown, NOT_FOUND)])
        self.assertEqual(self.stored(hidden.pk).status, DocumentStatus.DRAFT)

    def test_the_number_of_ids_is_limited(self) -> None:
        self.approver()
        draft = self.document()
        others = [uuid.uuid4() for _ in range(BULK_MAX)]

        self.assertEqual(self.post(draft.pk, *others).status_code, 400)
        self.assertEqual(self.post().status_code, 400)
        self.assertEqual(self.stored(draft.pk).status, DocumentStatus.DRAFT)

        self.assertEqual(len(self.results(draft.pk, *others[:-1])), BULK_MAX)

    def test_it_needs_the_generate_key(self) -> None:
        self.approver()
        draft = self.document()
        user = UserFactory(tenant=self.tenant)
        self.allow(VIEW, "students.student.view", user=user)

        self.assertEqual(self.post(draft.pk, user=user).status_code, 403)
        self.assertEqual(self.stored(draft.pk).status, DocumentStatus.DRAFT)

        self.allow(GENERATE, user=user)
        self.assertEqual(self.results(draft.pk, user=user)[0]["outcome"], PENDING)
