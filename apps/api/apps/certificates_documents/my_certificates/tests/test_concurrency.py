"""Two parents asking at once, and a parent cancelling while the office edits."""

from __future__ import annotations

from apps.certificates_documents.documents.services import update_draft
from apps.certificates_documents.documents.tests.base import field
from apps.certificates_documents.models import DocumentStatus, GeneratedDocument
from apps.certificates_documents.my_certificates.services import (
    cancel_request,
    request_certificate,
)
from apps.certificates_documents.templates.tests.test_concurrency import TwoCallersTestCase
from apps.certificates_documents.tests.factories import (
    CampusFactory,
    DocumentTemplateFactory,
    GeneratedDocumentFactory,
    StudentFactory,
    UserFactory,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_atomic


class TwoParentsTests(TwoCallersTestCase):
    def test_two_requests_at_once_leave_one_and_a_field_error(self) -> None:
        other_parent = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            template = DocumentTemplateFactory(tenant=self.tenant, requestable_in_portal=True)
            student = StudentFactory(tenant=self.tenant, campus=CampusFactory(tenant=self.tenant))

        def ask(actor) -> None:
            request_certificate(
                template=template, student=student, manual={}, purpose="", actor_id=actor.pk
            )

        error = self.race(lambda: ask(self.user), lambda: ask(other_parent))

        self.assertIsInstance(error, DomainRuleViolation)
        self.assertEqual(set(error.detail), {"template_id"})
        with tenant_atomic(self.tenant.id):
            document = GeneratedDocument.objects.get()
        self.assertEqual(document.created_by, self.user.pk)


class CancelAgainstEditTests(TwoCallersTestCase):
    """`self.user` is the parent who asked."""

    def setUp(self) -> None:
        super().setUp()
        self.officer = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            template = DocumentTemplateFactory(
                tenant=self.tenant, merge_fields=[field("manual.conduct", required=False)]
            )
            student = StudentFactory(tenant=self.tenant, campus=CampusFactory(tenant=self.tenant))
            self.document = GeneratedDocumentFactory(
                tenant=self.tenant,
                document_template=template,
                student=student,
                requested_in_portal=True,
                created_by=self.user.pk,
            )

    def office_edits(self) -> None:
        update_draft(self.document, manual={"manual.conduct": "Good"}, actor_id=self.officer.pk)

    def stored(self) -> GeneratedDocument:
        with tenant_atomic(self.tenant.id):
            return GeneratedDocument.objects.get(pk=self.document.pk)

    def test_an_edit_that_waited_for_the_parents_cancel_is_refused(self) -> None:
        error = self.race(
            lambda: cancel_request(self.document, actor_id=self.user.pk), self.office_edits
        )

        self.assertIsInstance(error, DomainRuleViolation)
        self.assertEqual(set(error.detail), {"status"})
        document = self.stored()
        self.assertEqual(document.status, DocumentStatus.CANCELLED)
        self.assertEqual(document.merge_data, {})

    def test_a_parents_cancel_that_waited_for_an_edit_starts_from_the_edited_draft(self) -> None:
        changes = []

        error = self.race(
            self.office_edits,
            lambda: changes.append(cancel_request(self.document, actor_id=self.user.pk)),
        )

        self.assertIsNone(error)
        (change,) = changes
        self.assertEqual(change.before.merge_data, {"manual.conduct": "Good"})
        document = self.stored()
        self.assertEqual(document.status, DocumentStatus.CANCELLED)
        self.assertEqual(document.merge_data, {"manual.conduct": "Good"})
