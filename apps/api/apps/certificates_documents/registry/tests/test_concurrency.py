"""Two callers at once (L30): two issues, two bulk issues, a revocation against a duplicate or a
render, and one request sent twice with the same `Idempotency-Key`."""

from __future__ import annotations

import uuid
from unittest import mock

from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from apps.certificates_documents.bulk.services import BULK_GENERATE_JOB, bulk_issue
from apps.certificates_documents.documents.rules import AlreadyIssuedThisSession
from apps.certificates_documents.documents.tests.base import DOCUMENTS, PREPARER_KEYS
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
    ISSUE_KEY,
    NOT_APPROVED,
    REVOKE_KEY,
    Issued,
    Revoked,
    issue,
    issue_duplicate,
    revoke,
)
from apps.certificates_documents.registry.tests.base import CERTIFICATES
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
    enable_feature,
    grant,
)
from apps.student_management.models import Student
from core.api.exceptions import DomainRuleViolation
from core.jobs.models import BackgroundJob
from core.notifications.models import Notification
from core.tenancy.context import tenant_atomic


class RegistryRaceTestCase(TwoCallersTestCase):
    """An enrolled student, and approved documents about them."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.school_class = ClassFactory(tenant=self.tenant)
            self.section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus
            )
        self.student = self.enrolled(name="2026-27", is_current=True)

    def enrolled(self, **session) -> Student:
        """A student enrolled in a new session."""
        with tenant_atomic(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=self.campus)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=AcademicSessionFactory(tenant=self.tenant, **session),
                school_class=self.school_class,
                section=self.section,
            )
        return student

    def template(self, **values) -> DocumentTemplate:
        with tenant_atomic(self.tenant.id):
            return DocumentTemplateFactory(tenant=self.tenant, **values)

    def document(self, template: DocumentTemplate, **values) -> GeneratedDocument:
        values.setdefault("student", self.student)
        with tenant_atomic(self.tenant.id):
            return GeneratedDocumentFactory(
                tenant=self.tenant,
                document_template=template,
                status=DocumentStatus.APPROVED,
                approved_by=uuid.uuid4(),
                preparer_ids=[self.user.pk],
                **values,
            )

    def statuses_by_serial(self) -> dict[str, str]:
        with tenant_atomic(self.tenant.id):
            return dict(IssuedCertificate.objects.values_list("serial_number", "status"))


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


class BulkIssueRaceTests(RegistryRaceTestCase):
    def test_two_batches_over_two_sessions_do_not_deadlock(self) -> None:
        """One template, two counters. Ordered by id, each batch holds the one the other needs."""
        template = self.template(serial_format="{session}-{seq}")
        last_year = self.enrolled(name="2025-26")
        first, second = (
            [
                self.document(template, id=uuid.UUID(int=number), student=student)
                for number, student in enumerate(people, start=start)
            ]
            for start, people in ((1, (last_year, self.student)), (3, (self.student, last_year)))
        )
        rows: list[dict] = []

        def issue_all(documents: list[GeneratedDocument], on_issued=lambda issued: None) -> None:
            outcomes, _ = bulk_issue(documents, actor_id=self.user.pk, on_issued=on_issued)
            rows.extend(outcomes.values())

        def first_batch(start_second) -> None:
            started: list[Issued] = []

            def after_each(issued: Issued) -> None:
                if not started:
                    started.append(issued)
                    start_second()  # returns once the second batch waits for this one

            issue_all(first, after_each)

        self.assertIsNone(self.race_from_inside(first_batch, lambda: issue_all(second)))

        self.assertEqual([row["outcome"] for row in rows], [DocumentStatus.ISSUED] * 4)
        self.assertEqual(
            set(self.statuses_by_serial()), {"2025-26-1", "2025-26-2", "2026-27-1", "2026-27-2"}
        )


class RevokeRaceTests(RegistryRaceTestCase):
    def setUp(self) -> None:
        super().setUp()
        grant(self.user, *PREPARER_KEYS)
        document = self.document(self.template(serial_format="A-{seq}"))
        with tenant_atomic(self.tenant.id):
            self.certificate = issue(document, actor_id=self.user.pk).certificate

    def duplicate(self) -> None:
        issue_duplicate(self.certificate, actor_id=self.user.pk)

    def revoke(self) -> Revoked:
        return revoke(self.certificate, actor_id=self.user.pk, reason="Issued by mistake.")

    def store(self) -> None:
        pdfs._store(self.certificate, b"%PDF-1.7 stand-in", actor_id=self.user.pk)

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
        answers: list[Revoked] = []
        self.assertIsNone(self.race(self.store, lambda: answers.append(self.revoke())))

        self.assertEqual(self.statuses_by_serial(), {"A-1": CertificateStatus.REVOKED})
        self.assertTrue(self.has_pdf())
        # Read after the wait, so the answer knows of the PDF.
        self.assertIsNotNone(answers[0].certificate.generated_document.file_id)


class SameKeyRaceTests(RegistryRaceTestCase):
    """One request sent twice at once, as a double click or a client's retry sends it."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.certificates")
            grant(self.user, *PREPARER_KEYS, ISSUE_KEY, REVOKE_KEY)
        self.approved = self.document(self.template(serial_format="A-{seq}"))
        renderer = mock.patch.object(pdfs, "render_pdf", return_value=b"%PDF-1.7 stand-in")
        renderer.start()
        self.addCleanup(renderer.stop)

    def issued(self) -> IssuedCertificate:
        with tenant_atomic(self.tenant.id):
            return issue(self.approved, actor_id=self.user.pk).certificate

    def send(self, path: str, body: dict):
        client = APIClient()  # a client of its own: the two run on different threads
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(self.user)}")
        return client.post(path, body, format="json", HTTP_IDEMPOTENCY_KEY="one-key")

    def assert_both_get_one_answer(self, path: str, body: dict, *, status: int) -> None:
        answers: list = []

        def call() -> None:
            answers.append(self.send(path, body))

        self.assertIsNone(self.race(call, call))

        self.assertEqual([answer.status_code for answer in answers], [status, status])
        first, second = (answer.json() for answer in answers)
        self.assertEqual(first["data"], second["data"])

    def test_one_key_sent_twice_at_once_makes_one_duplicate(self) -> None:
        path = f"{CERTIFICATES}/{self.issued().pk}:issue-duplicate"

        self.assert_both_get_one_answer(path, {}, status=202)

        self.assertEqual(
            self.statuses_by_serial(),
            {"A-1": CertificateStatus.ISSUED, "A-2": CertificateStatus.ISSUED},
        )

    def test_one_key_sent_twice_at_once_issues_once_and_answers_both(self) -> None:
        self.assert_both_get_one_answer(f"{DOCUMENTS}/{self.approved.pk}:issue", {}, status=202)

        self.assertEqual(self.statuses_by_serial(), {"A-1": CertificateStatus.ISSUED})

    def test_one_key_sent_twice_at_once_revokes_once_and_answers_both(self) -> None:
        path = f"{CERTIFICATES}/{self.issued().pk}:revoke"

        self.assert_both_get_one_answer(path, {"reason": "Issued by mistake."}, status=200)

        self.assertEqual(self.statuses_by_serial(), {"A-1": CertificateStatus.REVOKED})

    def test_one_key_sent_twice_at_once_bulk_issues_once_and_answers_both(self) -> None:
        body = {"ids": [str(self.approved.pk)]}

        self.assert_both_get_one_answer(f"{DOCUMENTS}:bulk-issue", body, status=200)

        self.assertEqual(self.statuses_by_serial(), {"A-1": CertificateStatus.ISSUED})

    def test_one_key_sent_twice_at_once_starts_one_bulk_generation(self) -> None:
        body = {
            "document_template_id": str(self.approved.document_template_id),
            "student_ids": [str(self.student.pk)],
        }

        self.assert_both_get_one_answer(f"{DOCUMENTS}:bulk-generate", body, status=202)

        with tenant_atomic(self.tenant.id):
            jobs = BackgroundJob.objects.filter(job_type=BULK_GENERATE_JOB)
            self.assertEqual(jobs.count(), 1)
