"""`POST /issued-certificates/{id}:issue-duplicate`: another copy with its own number and date."""

from __future__ import annotations

import datetime

from django.utils import timezone

from apps.certificates_documents.documents.tests.base import PREPARER_KEYS
from apps.certificates_documents.models import (
    CertificateStatus,
    CertificateVerificationRoute,
    DocumentStatus,
    IssuedCertificate,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.registry.services import ISSUE_KEY, REVOKE_KEY
from apps.certificates_documents.registry.tests.base import IssueAPITestCase
from apps.certificates_documents.registry.tests.test_pdfs import PdfTestCase
from apps.certificates_documents.tests.factories import UserFactory, enable_feature, grant
from apps.certificates_documents.uploads import SIGNATURE
from core.audit.models import AuditLog
from core.files.tests.factories import FileFactory
from core.jobs.tests.base import run_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class DuplicateTests(IssueAPITestCase):
    def test_duplicate_uses_original_snapshot_and_version(self) -> None:
        template = self.template()
        original = self.issued(self.approved(template, purpose="Bank account"))
        with tenant_context(self.tenant.id):
            template.status = TemplateStatus.SUPERSEDED
            template.save(update_fields=["status", "updated_at"])
            self.student.first_name = "Renamed"
            self.student.save(update_fields=["first_name", "updated_at"])

        copy = self.duplicated(original)

        source, document = original.generated_document, copy.generated_document
        self.assertNotEqual(document.pk, source.pk)
        self.assertEqual(document.status, DocumentStatus.ISSUED)
        self.assertEqual(document.merge_data, {"student.full_name": "Ayesha Khan"})
        self.assertEqual(document.preparer_ids, [self.user.pk])
        for name in ("document_template_id", "student_id", "purpose", "approved_by"):
            self.assertEqual(getattr(document, name), getattr(source, name), name)

    def test_a_duplicate_is_a_new_registry_row_naming_its_original(self) -> None:
        tomorrow = timezone.now() + datetime.timedelta(days=1)
        source = self.approved()
        self.assertEqual(self.issue(source, expires_at=tomorrow.isoformat()).status_code, 202)
        original = self.certificate_of(source)

        copy = self.duplicated(original)

        self.assertIs(copy.is_duplicate, True)
        self.assertEqual(copy.original_certificate_id, original.pk)
        self.assertEqual(copy.status, CertificateStatus.ISSUED)
        self.assertEqual(copy.serial_number, f"BON/{self.session.name}/00002")
        self.assertGreater(copy.issued_at, original.issued_at)
        self.assertEqual(copy.expires_at, tomorrow)
        for name in ("holder_name", "academic_session_id", "approved_by", "auto_approved"):
            self.assertEqual(getattr(copy, name), getattr(original, name), name)
        self.assertNotEqual(copy.verification_code, original.verification_code)
        route = CertificateVerificationRoute.objects.get(code=copy.verification_code)
        self.assertEqual((route.certificate_id, route.tenant_id), (copy.pk, self.tenant.pk))

    def test_a_certificate_given_once_per_session_can_still_be_duplicated(self) -> None:
        original = self.issued(self.approved(self.template(one_per_session=True)))

        copies = [self.duplicated(original), self.duplicated(original)]

        self.assertEqual([copy.one_per_session for copy in copies], [True, True])

    def test_eligibility_is_not_asked_again(self) -> None:
        enable_feature(self.tenant, "module.fees_finance")
        self.leave()
        template = self.template(category=TemplateCategory.TRANSFER_CERTIFICATE)
        original = self.issued(self.approved(template))
        self.owe()

        self.assertEqual(self.issue(self.approved(template)).status_code, 422)
        self.duplicated(original)

    def test_duplicate_of_revoked_is_refused(self) -> None:
        self.allow(REVOKE_KEY)
        original = self.issued(self.approved())
        self.assertEqual(self.post_revoke(original).status_code, 200)

        self.assert_refused(self.post_duplicate(original), "status")
        self.assertEqual(self.certificate_count(), 1)

    def test_a_duplicate_of_a_duplicate_is_refused(self) -> None:
        copy = self.duplicated(self.issued(self.approved()))

        self.assert_refused(self.post_duplicate(copy), "original_certificate_id")
        self.assertEqual(self.certificate_count(), 2)

    def test_an_unreadable_signature_refuses_the_duplicate(self) -> None:
        template = self.template()
        original = self.issued(self.approved(template))
        with tenant_context(self.tenant.id):
            # The file has a row and no stored bytes.
            signature = FileFactory(tenant=self.tenant, purpose=SIGNATURE.key)
            template.signatory_config = [
                {
                    "title": "Principal",
                    "name_source": "fixed",
                    "signature_file_id": str(signature.pk),
                }
            ]
            template.save(update_fields=["signatory_config", "updated_at"])

        self.assert_refused(self.post_duplicate(original), "signatory_config")
        self.assertEqual(self.certificate_count(), 1)

    def test_same_idempotency_key_returns_the_same_duplicate(self) -> None:
        original = self.issued(self.approved())

        first = self.post_duplicate(original, key="copy-1")
        second = self.post_duplicate(original, key="copy-1")

        self.assertEqual(first.status_code, 202, first.json())
        self.assertEqual(second.status_code, 202, second.json())
        self.assertEqual(second.json()["data"], first.json()["data"])
        self.assertEqual(self.certificate_count(), 2)

    def test_one_idempotency_key_does_not_cover_a_second_original(self) -> None:
        first, other = self.issued(self.approved()), self.issued(self.approved())
        self.assertEqual(self.post_duplicate(first, key="copy-1").status_code, 202)

        self.assertEqual(self.post_duplicate(other, key="copy-1").status_code, 422)

        self.assertEqual(self.certificate_count(), 3)

    def test_the_audit_row_names_the_original_and_holds_no_name_or_code(self) -> None:
        original = self.issued(self.approved())
        copy = self.duplicated(original)

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="issue_duplicate")
        self.assertEqual(log.resource_id, copy.generated_document_id)
        self.assertEqual(log.after["original_certificate_id"], str(original.pk))
        for secret in ("Ayesha", copy.verification_code, original.verification_code):
            self.assertNotIn(secret, str(log.after))

    def test_duplicating_needs_the_issue_key(self) -> None:
        original = self.issued(self.approved())
        preparer = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, user=preparer)
        client = self.bearer_client(preparer)

        self.assertEqual(self.post_duplicate(original, client=client).status_code, 403)
        self.allow(ISSUE_KEY, user=preparer)
        self.assertEqual(self.post_duplicate(original, client=client).status_code, 202)

    def test_a_class_scoped_issuer_duplicates_in_their_own_section_only(self) -> None:
        teacher, _ = self.class_teacher()
        grant(teacher, ISSUE_KEY, scope=RecordScope.ASSIGNED)
        client = self.bearer_client(teacher)
        template = self.template()
        mine = self.issued(self.approved(template))
        other = self.issued(self.approved(template, student=self.outsider()))

        self.assertEqual(self.post_duplicate(other, client=client).status_code, 404)
        self.assertEqual(self.post_duplicate(mine, client=client).status_code, 202)
        self.assertEqual(self.certificate_count(), 3)


class DuplicatePdfTests(PdfTestCase):
    def test_duplicate_prints_its_own_date_and_the_originals_serial(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        original = self.issued(self.approved())
        copy = self.duplicated(original)
        with tenant_context(self.tenant.id):
            for row, day in (
                (original, datetime.date(2026, 3, 10)),
                (copy, datetime.date(2026, 5, 1)),
            ):
                IssuedCertificate.objects.filter(pk=row.pk).update(
                    issued_at=datetime.datetime.combine(day, datetime.time(20), datetime.UTC)
                )

        self.run_job(copy)

        page = self.render_pdf.call_args.args[0]
        self.assertIn(f"Serial number: {copy.serial_number}", page)
        self.assertIn("Issued on: 2026-05-02", page)
        self.assertIn(f"Duplicate of {original.serial_number}, issued on 2026-03-11", page)

    def test_a_duplicate_gets_its_own_pdf_once_it_commits(self) -> None:
        original = self.issue_and_render(self.approved())

        response = run_on_commit(self, lambda: self.post_duplicate(original))

        copy = self.certificate(response.json()["data"]["certificate"]["id"])
        self.assertIsNotNone(self.file_id_of(copy))
        self.assertNotEqual(self.file_id_of(copy), self.file_id_of(original))
