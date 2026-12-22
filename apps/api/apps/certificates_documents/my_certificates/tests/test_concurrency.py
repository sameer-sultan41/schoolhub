"""Two parents asking for one certificate at once: the constraint refuses the second."""

from __future__ import annotations

from apps.certificates_documents.models import GeneratedDocument
from apps.certificates_documents.my_certificates.services import request_certificate
from apps.certificates_documents.templates.tests.test_concurrency import TwoCallersTestCase
from apps.certificates_documents.tests.factories import (
    CampusFactory,
    DocumentTemplateFactory,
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
