"""`POST /generated-documents/{id}:issue`: what may be issued, its number and its registry row."""

from __future__ import annotations

import datetime
import uuid
from unittest import mock

from django.utils import timezone

from apps.certificates_documents.documents.tests.base import PREPARER_KEYS, field
from apps.certificates_documents.models import (
    CertificateStatus,
    CertificateVerificationRoute,
    DocumentStatus,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.registry.services import ISSUE_KEY, REVOKE_KEY, issue
from apps.certificates_documents.registry.tests.base import CERTIFICATES, IssueAPITestCase
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    IssuedCertificateFactory,
    StudentFactory,
    UserFactory,
    disable_feature,
    enable_feature,
    grant,
)
from apps.certificates_documents.uploads import SIGNATURE
from apps.school_organization.uploads import SCHOOL_LOGO
from apps.student_management.models import (
    StudentStatus,
    StudentTransfer,
    TransferStatus,
    TransferType,
)
from apps.student_management.tests.factories import StudentTransferFactory
from core.audit.models import AuditLog
from core.files.tests.factories import FileFactory
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings


class IssueTests(IssueAPITestCase):
    def test_an_issued_certificate_records_its_document_holder_and_approver(self) -> None:
        template = self.template()
        document = self.approved(template)

        response = self.issue(document)

        self.assertEqual(response.status_code, 202, response.json())
        certificate = self.certificate_of(document)
        self.assertEqual(certificate.status, CertificateStatus.ISSUED)
        self.assertEqual(certificate.serial_number, f"BON/{self.session.name}/00001")
        self.assertEqual(certificate.certificate_type, TemplateCategory.BONAFIDE)
        self.assertEqual(certificate.template_code, template.code)
        self.assertEqual(certificate.student_id, self.student.pk)
        self.assertEqual(certificate.academic_session_id, self.session.pk)
        self.assertEqual(certificate.holder_name, "Ayesha Khan")
        self.assertEqual(certificate.approved_by, document.approved_by)
        self.assertIs(certificate.auto_approved, False)
        self.assertEqual(certificate.created_by, self.user.pk)
        self.assertEqual(self.stored(document.pk).status, DocumentStatus.ISSUED)
        route = CertificateVerificationRoute.objects.get(certificate_id=certificate.pk)
        self.assertEqual(route.code, certificate.verification_code)
        self.assertEqual(route.tenant_id, self.tenant.id)

    def test_a_document_nobody_had_to_approve_is_recorded_as_auto_approved(self) -> None:
        document = self.approved(self.template(requires_approval=False), approved_by=None)

        certificate = self.issued(document)

        self.assertIs(certificate.auto_approved, True)
        self.assertIsNone(certificate.approved_by)

    def test_unapproved_document_cannot_be_issued(self) -> None:
        template = self.template()
        for state in DocumentStatus:
            if state == DocumentStatus.APPROVED:
                continue
            with self.subTest(status=state):
                document = self.approved(template, status=state)

                self.assert_refused(self.issue(document), "status")
        self.assertEqual(self.certificate_count(), 0)

    def test_a_document_issues_from_its_own_template_version_after_a_newer_one(self) -> None:
        template = self.template(status=TemplateStatus.SUPERSEDED, serial_format="OLD-{seq}")

        self.assertEqual(self.issued(self.approved(template)).serial_number, "OLD-1")

    def test_same_idempotency_key_returns_same_certificate(self) -> None:
        document = self.approved()

        first = self.issue(document, key="issue-1")
        second = self.issue(document, key="issue-1")

        self.assertEqual(first.status_code, 202, first.json())
        self.assertEqual(second.status_code, first.status_code, second.json())
        self.assertEqual(second.json()["data"], first.json()["data"])
        self.assertEqual(self.certificate_count(), 1)

    def test_one_idempotency_key_does_not_cover_a_second_document(self) -> None:
        self.issue(self.approved(), key="issue-1")
        other = self.approved()

        self.assertEqual(self.issue(other, key="issue-1").status_code, 422)
        self.assertEqual(self.stored(other.pk).status, DocumentStatus.APPROVED)

    def test_the_audit_row_holds_no_value_name_or_code(self) -> None:
        template = self.template(field("student.full_name"), field("manual.conduct"))
        document = self.approved(
            template,
            merge_data={"student.full_name": "Ayesha Khan", "manual.conduct": "MARKER-7731"},
        )

        certificate = self.issued(document)

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="issue", resource_id=document.pk)
        self.assertEqual(log.before["status"], DocumentStatus.APPROVED)
        self.assertEqual(log.after["status"], DocumentStatus.ISSUED)
        self.assertEqual(log.after["certificate_id"], str(certificate.pk))
        for secret in ("MARKER-7731", "Ayesha", certificate.verification_code):
            self.assertNotIn(secret, f"{log.before}{log.after}")


class ExpiryTests(IssueAPITestCase):
    def test_a_future_expiry_is_kept_and_a_past_one_refused(self) -> None:
        tomorrow = timezone.now() + datetime.timedelta(days=1)
        kept, refused = self.approved(), self.approved()

        self.assertEqual(self.issue(kept, expires_at=tomorrow.isoformat()).status_code, 202)
        yesterday = tomorrow - datetime.timedelta(days=2)

        self.assert_refused(self.issue(refused, expires_at=yesterday.isoformat()), "expires_at")
        self.assertEqual(self.certificate_of(kept).expires_at, tomorrow)

    def test_expiry_refused_on_one_per_session(self) -> None:
        document = self.approved(self.template(one_per_session=True))
        tomorrow = timezone.now() + datetime.timedelta(days=1)

        self.assert_refused(self.issue(document, expires_at=tomorrow.isoformat()), "expires_at")
        self.assertEqual(self.issue(document).status_code, 202)


class EligibilityAtIssueTests(IssueAPITestCase):
    """The record can change after a document was approved."""

    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.fees_finance")
        self.leave()
        self.tc = self.template(category=TemplateCategory.TRANSFER_CERTIFICATE)
        self.document_to_issue = self.approved(self.tc)

    def test_dues_added_after_approval_block_issue(self) -> None:
        self.owe()

        self.assert_refused(self.issue(self.document_to_issue), "student_id")
        self.assertEqual(self.certificate_count(), 0)

    def test_readmitted_student_blocks_transfer_certificate(self) -> None:
        with tenant_context(self.tenant.id):
            later = AcademicSessionFactory(tenant=self.tenant)
        self.enrol(self.student, session=later)

        self.assert_refused(self.issue(self.document_to_issue), "student_id")
        self.assertEqual(self.certificate_count(), 0)

    def test_a_second_certificate_of_the_session_is_refused(self) -> None:
        template = self.template(one_per_session=True)
        first, second = self.approved(template), self.approved(template)
        self.issued(first)

        self.assert_refused(self.issue(second), "student_id")


class TransferLinkTests(IssueAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.leave()
        self.student_is(StudentStatus.TRANSFERRED)
        self.tc = self.template(category=TemplateCategory.TRANSFER_CERTIFICATE)

    def student_is(self, status: str) -> None:
        with tenant_context(self.tenant.id):
            self.student.status = status
            self.student.save(update_fields=["status", "updated_at"])

    def transfer(self, day: int = 31, **values) -> StudentTransfer:
        with tenant_context(self.tenant.id):
            return StudentTransferFactory(
                **{
                    "tenant": self.tenant,
                    "student": self.student,
                    "from_campus": self.campus,
                    "transfer_type": TransferType.OUTGOING,
                    "status": TransferStatus.COMPLETED,
                    "decided_by": self.user.pk,
                    "decided_at": timezone.now(),
                    "effective_date": datetime.date(2026, 8, day),
                    **values,
                }
            )

    def linked_document(self, transfer: StudentTransfer) -> uuid.UUID | None:
        with tenant_context(self.tenant.id):
            return StudentTransfer.objects.get(pk=transfer.pk).certificate_document_id

    def test_issue_links_the_transfer_record(self) -> None:
        latest = self.transfer()
        others = [
            self.transfer(day=1),
            self.transfer(transfer_type=TransferType.INTER_CAMPUS, to_campus=self.campus),
            self.transfer(status=TransferStatus.APPROVED),
        ]
        document = self.approved(self.tc)

        self.issued(document)

        self.assertEqual(self.linked_document(latest), document.pk)
        self.assertEqual([self.linked_document(other) for other in others], [None] * 3)

    def test_another_certificate_or_a_withdrawn_student_links_nothing(self) -> None:
        transfer = self.transfer()

        self.issued(self.approved())
        self.student_is(StudentStatus.WITHDRAWN)
        self.issued(self.approved(self.tc))

        self.assertIsNone(self.linked_document(transfer))

    def test_reissue_allowed_after_revocation(self) -> None:
        """The new certificate replaces the revoked one on the transfer record."""
        self.allow(REVOKE_KEY)
        transfer = self.transfer()
        once = self.template(
            category=TemplateCategory.TRANSFER_CERTIFICATE, code="tc-once", one_per_session=True
        )
        first, second = self.approved(once), self.approved(once)
        certificate = self.issued(first)
        self.assert_refused(self.issue(second), "student_id")
        self.assertEqual(self.linked_document(transfer), first.pk)

        self.assertEqual(self.post_revoke(certificate).status_code, 200)
        self.issued(second)

        self.assertEqual(self.linked_document(transfer), second.pk)


class SerialNumberTests(IssueAPITestCase):
    def test_serials_restart_per_session(self) -> None:
        template = self.template()
        with tenant_context(self.tenant.id):
            other_session = AcademicSessionFactory(tenant=self.tenant)
            newcomer = StudentFactory(tenant=self.tenant, campus=self.campus)
        self.enrol(newcomer, session=other_session)

        serials = [
            self.issued(self.approved(template, student=student)).serial_number
            for student in (self.student, self.student, newcomer)
        ]

        self.assertEqual(
            serials,
            [
                f"BON/{self.session.name}/00001",
                f"BON/{self.session.name}/00002",
                f"BON/{other_session.name}/00001",
            ],
        )

    def test_failed_issue_burns_no_serial(self) -> None:
        """The insert fails after the counter moved, because the number is already taken."""
        template = self.template(serial_format="A-{seq}")
        with tenant_context(self.tenant.id):
            taken = IssuedCertificateFactory(
                tenant=self.tenant,
                generated_document=self.approved(template, status=DocumentStatus.ISSUED),
                student=self.student,
                serial_number="A-1",
            )
        document = self.approved(template)

        self.assert_refused(self.issue(document), "serial_format")
        self.assertEqual(self.stored(document.pk).status, DocumentStatus.APPROVED)

        with tenant_context(self.tenant.id):
            taken.serial_number = "A-0"
            taken.save(update_fields=["serial_number"])
        self.assertEqual(self.issued(document).serial_number, "A-1")

    def test_serial_too_long_for_its_column_is_422_and_burns_no_number(self) -> None:
        template = self.template(serial_format="SCHOOL-CERTIFICATE/{session}/{seq}")
        document = self.approved(template)
        name = self.session.name
        self.rename_session("S" * 50)

        self.assert_refused(self.issue(document), "serial_format")
        self.assertEqual(self.certificate_count(), 0)

        self.rename_session(name)
        self.assertEqual(self.issued(document).serial_number, f"SCHOOL-CERTIFICATE/{name}/1")

    def rename_session(self, name: str) -> None:
        with tenant_context(self.tenant.id):
            self.session.name = name
            self.session.save(update_fields=["name", "updated_at"])

    def test_the_year_is_the_schools_and_not_the_servers(self) -> None:
        self.tenant.timezone = "Asia/Karachi"
        self.tenant.save(update_fields=["timezone"])
        document = self.approved(self.template(serial_format="{year}-{seq}"))
        new_years_eve_utc = datetime.datetime(2026, 12, 31, 20, tzinfo=datetime.UTC)

        with (
            tenant_context(self.tenant.id),
            mock.patch("django.utils.timezone.now", return_value=new_years_eve_utc),
        ):
            certificate = issue(document, actor_id=self.user.pk).certificate

        self.assertEqual(certificate.serial_number, "2027-1")

    def test_a_school_with_no_session_prints_the_year(self) -> None:
        self.forget_enrolment()
        with tenant_context(self.tenant.id):
            self.session.is_current = False
            self.session.save(update_fields=["is_current", "updated_at"])

        certificate = self.issued(self.approved(self.template(serial_format="{session}-{seq}")))

        year = timezone.localdate(certificate.issued_at, self.tenant.zone).year
        self.assertEqual(certificate.serial_number, f"{year}-1")
        self.assertIsNone(certificate.academic_session_id)


class ConfiguredImageTests(IssueAPITestCase):
    """The test storage opens every file as empty, so a stored image here is never readable."""

    def signed_by(self, **signatory):
        return self.template(
            signatory_config=[{"title": "Principal", "name_source": "fixed", **signatory}]
        )

    def file(self, purpose: str):
        with tenant_context(self.tenant.id):
            return FileFactory(tenant=self.tenant, purpose=purpose)

    def test_an_unreadable_signature_refuses_the_issue(self) -> None:
        signature = self.file(SIGNATURE.key)
        document = self.approved(self.signed_by(signature_file_id=str(signature.pk)))

        self.assert_refused(self.issue(document), "signatory_config")
        self.assertEqual(self.certificate_count(), 0)

    def test_an_unreadable_logo_refuses_the_issue(self) -> None:
        logo = self.file(SCHOOL_LOGO.key)
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"logo_file_id": logo.pk}
            )

        self.assert_refused(self.issue(self.approved()), "logo_file_id")
        self.assertEqual(self.certificate_count(), 0)

        # A letterhead without the logo does not need it.
        plain = self.template(header_config={"show_logo": False})
        self.assertEqual(self.issue(self.approved(plain)).status_code, 202)

    def test_a_signatory_with_no_stored_signature_signs_by_hand(self) -> None:
        self.assertEqual(self.issue(self.approved(self.signed_by())).status_code, 202)


class WhoMayIssueTests(IssueAPITestCase):
    def test_issuing_needs_its_own_key(self) -> None:
        document = self.approved()
        preparer = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, user=preparer)
        client = self.bearer_client(preparer)

        self.assertEqual(self.issue(document, client=client).status_code, 403)
        self.allow(ISSUE_KEY, user=preparer)
        self.assertEqual(self.issue(document, client=client).status_code, 202)

    def test_a_class_scoped_issuer_reaches_their_own_section_only(self) -> None:
        user, _ = self.class_teacher()
        grant(user, ISSUE_KEY, scope=RecordScope.ASSIGNED)
        client = self.bearer_client(user)
        template = self.template()
        mine = self.approved(template)
        other = self.approved(template, student=self.outsider())

        self.assertEqual(self.issue(other, client=client).status_code, 404)
        self.assertEqual(self.issue(mine, client=client).status_code, 202)
        self.assertEqual(self.stored(other.pk).status, DocumentStatus.APPROVED)

    def test_the_module_flag_closes_issue_and_the_registry(self) -> None:
        document = self.approved()
        certificate = self.issued(document)
        self.allow(REVOKE_KEY)
        disable_feature(self.tenant, "module.certificates")

        for response in (
            self.issue(self.approved()),
            self.client.get(CERTIFICATES),
            self.client.get(f"{CERTIFICATES}/{certificate.pk}"),
            self.client.post(f"{CERTIFICATES}/{certificate.pk}:render"),
            self.client.get(f"{CERTIFICATES}/{certificate.pk}:download"),
            self.post_duplicate(certificate),
            self.post_revoke(certificate),
        ):
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")
