"""Two callers at once (L30): two issues, and a revocation against a duplicate or a render."""

from __future__ import annotations

import uuid

from apps.certificates_documents.documents.rules import AlreadyIssuedThisSession
from apps.certificates_documents.documents.tests.base import PREPARER_KEYS
from apps.certificates_documents.models import (
    CertificateStatus,
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    IssuedCertificate,
    TemplateCategory,
)
from apps.certificates_documents.notifications import ISSUED, REVOKED
from apps.certificates_documents.registry import pdfs
from apps.certificates_documents.registry.services import (
    DUPLICATE_OF_REVOKED,
    NOT_APPROVED,
    issue,
    issue_duplicate,
    revoke,
)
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
    grant,
)
from core.api.exceptions import DomainRuleViolation
from core.notifications.models import Notification
from core.tenancy.context import tenant_atomic


class RegistryRaceTestCase(TwoCallersTestCase):
    """An enrolled student, and approved documents about them."""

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
                preparer_ids=[self.user.pk],
            )


class IssueRaceTests(RegistryRaceTestCase):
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


class RevokeRaceTests(RegistryRaceTestCase):
    def setUp(self) -> None:
        super().setUp()
        grant(self.user, *PREPARER_KEYS)
        document = self.document(self.template(serial_format="A-{seq}"))
        with tenant_atomic(self.tenant.id):
            self.certificate = issue(document, actor_id=self.user.pk).certificate

    def duplicate(self) -> None:
        issue_duplicate(self.certificate, actor_id=self.user.pk)

    def revoke(self) -> None:
        revoke(self.certificate, actor_id=self.user.pk, reason="Issued by mistake.")

    def store(self) -> None:
        pdfs._store(self.certificate, b"%PDF-1.7 stand-in", actor_id=self.user.pk)

    def statuses_by_serial(self) -> dict[str, str]:
        with tenant_atomic(self.tenant.id):
            return dict(IssuedCertificate.objects.values_list("serial_number", "status"))

    def has_pdf(self) -> bool:
        with tenant_atomic(self.tenant.id):
            document = GeneratedDocument.objects.get(pk=self.certificate.generated_document_id)
            return document.file_id is not None

    def test_concurrent_duplicate_and_revoke_leaves_nothing_valid(self) -> None:
        self.assertIsNone(self.race(self.duplicate, self.revoke))

        self.assertEqual(
            self.statuses_by_serial(),
            {"A-1": CertificateStatus.REVOKED, "A-2": CertificateStatus.REVOKED},
        )

    def test_a_duplicate_that_waited_for_a_revocation_is_refused(self) -> None:
        error = self.race(self.revoke, self.duplicate)

        self.assertIsInstance(error, DomainRuleViolation)
        self.assertIn(DUPLICATE_OF_REVOKED, str(error))
        self.assertEqual(self.statuses_by_serial(), {"A-1": CertificateStatus.REVOKED})

    def test_a_pdf_stored_after_a_revocation_is_kept_and_not_announced(self) -> None:
        self.assertIsNone(self.race(self.revoke, self.store))

        self.assertEqual(self.statuses_by_serial(), {"A-1": CertificateStatus.REVOKED})
        self.assertTrue(self.has_pdf())
        with tenant_atomic(self.tenant.id):
            told = Notification.objects.filter(event_key__in=(ISSUED, REVOKED))
            self.assertEqual([notice.event_key for notice in told], [REVOKED])

    def test_a_revocation_that_waited_for_the_pdf_loses_neither(self) -> None:
        self.assertIsNone(self.race(self.store, self.revoke))

        self.assertEqual(self.statuses_by_serial(), {"A-1": CertificateStatus.REVOKED})
        self.assertTrue(self.has_pdf())
