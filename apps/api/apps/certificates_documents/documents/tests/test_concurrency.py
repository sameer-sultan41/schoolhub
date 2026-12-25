"""Two people changing one document at once: the row lock decides what the second one reads."""

from __future__ import annotations

from apps.certificates_documents.documents.services import cancel, update_draft
from apps.certificates_documents.documents.tests.base import field
from apps.certificates_documents.models import DocumentStatus, GeneratedDocument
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


class TwoEditorsTests(TwoCallersTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.colleague = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            template = DocumentTemplateFactory(
                tenant=self.tenant,
                merge_fields=[
                    field("manual.conduct", required=False),
                    field("manual.remarks", required=False),
                ],
            )
            student = StudentFactory(tenant=self.tenant, campus=CampusFactory(tenant=self.tenant))
            self.document = GeneratedDocumentFactory(
                tenant=self.tenant, document_template=template, student=student
            )

    def stored(self) -> GeneratedDocument:
        with tenant_atomic(self.tenant.id):
            return GeneratedDocument.objects.get(pk=self.document.pk)

    def edit(self, actor, key: str, value: str) -> None:
        update_draft(self.document, manual={key: value}, actor_id=actor.pk)

    def test_two_edits_at_once_keep_both_preparers_and_both_values(self) -> None:
        error = self.race(
            lambda: self.edit(self.user, "manual.conduct", "Good"),
            lambda: self.edit(self.colleague, "manual.remarks", "Prefect"),
        )

        self.assertIsNone(error)
        document = self.stored()
        self.assertEqual(document.preparer_ids, [self.user.pk, self.colleague.pk])
        self.assertEqual(
            document.merge_data, {"manual.conduct": "Good", "manual.remarks": "Prefect"}
        )

    def test_an_edit_that_waited_for_a_cancel_is_refused(self) -> None:
        error = self.race(
            lambda: cancel(self.document, actor_id=self.user.pk, reason=""),
            lambda: self.edit(self.colleague, "manual.remarks", "Prefect"),
        )

        self.assertIsInstance(error, DomainRuleViolation)
        document = self.stored()
        self.assertEqual(document.status, DocumentStatus.CANCELLED)
        self.assertEqual(document.merge_data, {})
