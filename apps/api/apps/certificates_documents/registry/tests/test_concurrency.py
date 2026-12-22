"""Two issues at once (L30): one document twice, and one session's certificate twice."""

from __future__ import annotations

import uuid

from apps.certificates_documents.documents.rules import AlreadyIssuedThisSession
from apps.certificates_documents.models import (
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    IssuedCertificate,
    TemplateCategory,
)
from apps.certificates_documents.registry.services import NOT_APPROVED, issue
from apps.certificates_documents.templates.tests.test_concurrency import TwoCallersTestCase
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    DocumentTemplateFactory,
    GeneratedDocumentFactory,
    SectionFactory,
    StudentEnrollmentFactory,
    StudentFactory,
)
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_atomic


class IssueRaceTests(TwoCallersTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
            school_class = ClassFactory(tenant=self.tenant)
            self.student = StudentFactory(tenant=self.tenant, campus=campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=AcademicSessionFactory(tenant=self.tenant, is_current=True),
                school_class=school_class,
                section=SectionFactory(
                    tenant=self.tenant, school_class=school_class, campus=campus
                ),
            )

    def template(self, **values) -> DocumentTemplate:
        with tenant_atomic(self.tenant.id):
            return DocumentTemplateFactory(tenant=self.tenant, **values)

    def document(self, template: DocumentTemplate) -> GeneratedDocument:
        with tenant_atomic(self.tenant.id):
            return GeneratedDocumentFactory(
                tenant=self.tenant,
                document_template=template,
                student=self.student,
                status=DocumentStatus.APPROVED,
                approved_by=uuid.uuid4(),
            )

    def race_issue(self, first: GeneratedDocument, second: GeneratedDocument) -> Exception | None:
        return self.race(
            lambda: issue(first, actor_id=self.user.pk),
            lambda: issue(second, actor_id=self.user.pk),
        )

    def serials(self) -> list[str]:
        with tenant_atomic(self.tenant.id):
            return list(IssuedCertificate.objects.values_list("serial_number", flat=True))

    def test_concurrent_issue_creates_one_certificate(self) -> None:
        document = self.document(self.template(serial_format="A-{seq}"))

        error = self.race_issue(document, document)

        self.assertIsInstance(error, DomainRuleViolation)
        self.assertIn(NOT_APPROVED, str(error))
        self.assertEqual(self.serials(), ["A-1"])

    def test_one_sessions_certificate_issued_twice_at_once_refuses_the_second(self) -> None:
        """Both pass the eligibility check, so only the constraint stops the second."""
        for category in (TemplateCategory.BONAFIDE, TemplateCategory.CUSTOM):
            with self.subTest(category=category):
                template = self.template(
                    category=category, one_per_session=True, serial_format=f"{category}-{{seq}}"
                )

                error = self.race_issue(self.document(template), self.document(template))

                self.assertIsInstance(error, AlreadyIssuedThisSession)
                self.assertIn(f"{category}-1", self.serials())
                self.assertNotIn(f"{category}-2", self.serials())
