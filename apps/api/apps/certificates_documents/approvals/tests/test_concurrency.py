"""Two writes to one document's steps at once: the second waits for the lock, then is refused."""

from __future__ import annotations

from unittest import mock

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY, alive_approvals
from apps.certificates_documents.approvals.services import (
    MOVED_ON,
    NOT_A_DRAFT,
    NOT_PENDING,
    decide,
    reassign,
    submit,
)
from apps.certificates_documents.approvals.tests.base import ANY
from apps.certificates_documents.documents.services import cancel
from apps.certificates_documents.models import (
    ApprovalStepDecision,
    CertificateApproval,
    DocumentStatus,
    GeneratedDocument,
)
from apps.certificates_documents.tasks import (
    notify_certificate_approvers,
    notify_certificate_rejected,
)
from apps.certificates_documents.templates.tests.test_concurrency import TwoCallersTestCase
from apps.certificates_documents.tests.factories import (
    CampusFactory,
    DocumentTemplateFactory,
    GeneratedDocumentFactory,
    StudentFactory,
    UserFactory,
    grant,
)
from core.api.exceptions import Conflict, DomainRuleViolation
from core.tenancy.context import tenant_atomic

PENDING, APPROVED = ApprovalStepDecision.PENDING, ApprovalStepDecision.APPROVED
SKIPPED = ApprovalStepDecision.SKIPPED


class TwoDecisionsTests(TwoCallersTestCase):
    """`self.user` prepares; `self.first` and `self.second` may decide any step."""

    def setUp(self) -> None:
        super().setUp()
        for task in (notify_certificate_approvers, notify_certificate_rejected):
            patcher = mock.patch.object(task, "delay")
            patcher.start()
            self.addCleanup(patcher.stop)
        self.first, self.second = UserFactory(tenant=self.tenant), UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            for user in (self.first, self.second):
                grant(user, APPROVE_KEY)
            self.student = StudentFactory(
                tenant=self.tenant, campus=CampusFactory(tenant=self.tenant)
            )

    def draft(self, *chain: dict) -> GeneratedDocument:
        with tenant_atomic(self.tenant.id):
            template = DocumentTemplateFactory(tenant=self.tenant, approval_chain=list(chain))
            return GeneratedDocumentFactory(
                tenant=self.tenant, document_template=template, student=self.student
            )

    def pending(self, *chain: dict) -> GeneratedDocument:
        draft = self.draft(*chain)
        with tenant_atomic(self.tenant.id):
            submit(draft, actor_id=self.user.pk)
        return self.stored(draft)

    def stored(self, document: GeneratedDocument) -> GeneratedDocument:
        """The document with its steps, as a request loads it."""
        with tenant_atomic(self.tenant.id):
            documents = GeneratedDocument.objects.prefetch_related(alive_approvals())
            return documents.get(pk=document.pk)

    def decisions(self, document: GeneratedDocument) -> list[str]:
        with tenant_atomic(self.tenant.id):
            steps = CertificateApproval.objects.filter(generated_document=document)
            return list(steps.order_by("level").values_list("decision", flat=True))

    def assert_refusal(self, error: Exception | None, field: str, reason: str) -> None:
        self.assertIsInstance(error, DomainRuleViolation)
        self.assertEqual({key: str(text) for key, text in error.detail.items()}, {field: reason})

    def assert_moved_on(self, error: Exception | None) -> None:
        self.assertIsInstance(error, Conflict)
        self.assertEqual(str(error.detail), MOVED_ON)

    def test_concurrent_approve_and_reject_decides_once(self) -> None:
        document = self.pending(ANY)

        error = self.race(
            lambda: decide(document, actor_id=self.first.pk, level=1, approve=True),
            lambda: decide(document, actor_id=self.second.pk, level=1, approve=False, note="No"),
        )

        self.assert_refusal(error, "status", NOT_PENDING)
        stored = self.stored(document)
        self.assertEqual(stored.status, DocumentStatus.APPROVED)
        self.assertEqual(stored.approved_by, self.first.pk)
        self.assertEqual(stored.rejection_reason, "")
        self.assertEqual(self.decisions(document), [APPROVED])

    def test_two_approvals_of_one_step_do_not_decide_the_next(self) -> None:
        document = self.pending(ANY, ANY)

        error = self.race(
            lambda: decide(document, actor_id=self.first.pk, level=1, approve=True),
            lambda: decide(document, actor_id=self.second.pk, level=1, approve=True),
        )

        self.assert_moved_on(error)
        self.assertEqual(self.stored(document).status, DocumentStatus.PENDING_APPROVAL)
        self.assertEqual(self.decisions(document), [APPROVED, PENDING])

    def test_an_approval_that_waited_for_a_cancel_is_refused(self) -> None:
        document = self.pending(ANY)

        error = self.race(
            lambda: cancel(document, actor_id=self.user.pk, reason="Not needed."),
            lambda: decide(document, actor_id=self.second.pk, level=1, approve=True),
        )

        self.assert_refusal(error, "status", NOT_PENDING)
        self.assertEqual(self.stored(document).status, DocumentStatus.CANCELLED)
        self.assertEqual(self.decisions(document), [SKIPPED])

    def test_a_reassignment_that_waited_for_an_approval_is_refused(self) -> None:
        document = self.pending(ANY, ANY)

        error = self.race(
            lambda: decide(document, actor_id=self.first.pk, level=1, approve=True),
            lambda: reassign(
                document, assignee_user_id=self.second.pk, actor_id=self.user.pk, level=1
            ),
        )

        self.assert_moved_on(error)
        with tenant_atomic(self.tenant.id):
            steps = CertificateApproval.objects.filter(generated_document=document)
            self.assertFalse(steps.filter(assignee_user_id__isnull=False).exists())

    def test_two_submissions_at_once_create_one_chain(self) -> None:
        document = self.draft(ANY, ANY)

        error = self.race(
            lambda: submit(document, actor_id=self.user.pk),
            lambda: submit(document, actor_id=self.second.pk),
        )

        self.assert_refusal(error, "status", NOT_A_DRAFT)
        self.assertEqual(self.stored(document).preparer_ids, [self.user.pk])
        self.assertEqual(self.decisions(document), [PENDING, PENDING])
