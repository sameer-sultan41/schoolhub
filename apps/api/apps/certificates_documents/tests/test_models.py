"""The rules the database enforces, and the record scopes of documents and certificates."""

from __future__ import annotations

import uuid

from django.db import IntegrityError, connection, transaction

from apps.certificates_documents.models import (
    ONE_PER_BATCH_STAFF_CONSTRAINT,
    ONE_PER_BATCH_STUDENT_CONSTRAINT,
    CertificateApproval,
    CertificateStatus,
    CertificateVerificationRoute,
    GeneratedDocument,
    IssuedCertificate,
    SubjectType,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    DocumentTemplateFactory,
    GeneratedDocumentFactory,
    GuardianFactory,
    IssuedCertificateFactory,
    SectionFactory,
    StaffFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    StudentGuardianFactory,
    TenantFactory,
    UserFactory,
)
from core.approvals.chain import STEP_ANY
from core.jobs.services import create_job
from core.tenancy.context import tenant_context


class CertificateModelTestCase(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        # Every test here works on the ORM directly, so the tenant stays bound throughout.
        self.enterContext(tenant_context(self.tenant.id))
        self.student = StudentFactory(tenant=self.tenant, campus=self.campus)
        self.student_template = DocumentTemplateFactory(tenant=self.tenant)
        self.staff_template = DocumentTemplateFactory(
            tenant=self.tenant,
            category=TemplateCategory.STAFF_NOC,
            subject_type=SubjectType.STAFF,
        )

    def student_document(self, student=None) -> GeneratedDocument:
        return GeneratedDocumentFactory(
            tenant=self.tenant,
            document_template=self.student_template,
            student=student or self.student,
        )

    def staff_document(self, staff=None) -> GeneratedDocument:
        return GeneratedDocumentFactory(
            tenant=self.tenant,
            document_template=self.staff_template,
            subject_type=SubjectType.STAFF,
            staff=staff or self.staff,
        )

    def student_certificate(self, student=None, **fields) -> IssuedCertificate:
        student = student or self.student
        return IssuedCertificateFactory(
            tenant=self.tenant,
            generated_document=self.student_document(student),
            student=student,
            **fields,
        )

    def staff_certificate(self, staff=None, **fields) -> IssuedCertificate:
        staff = staff or self.staff
        return IssuedCertificateFactory(
            tenant=self.tenant,
            generated_document=self.staff_document(staff),
            staff=staff,
            certificate_type=TemplateCategory.STAFF_NOC,
            template_code="staff-noc",
            **fields,
        )


class TemplateConstraintTests(CertificateModelTestCase):
    def test_one_active_template_per_code_and_locale(self) -> None:
        DocumentTemplateFactory(tenant=self.tenant, code="tc", version=1)

        with (
            self.assertRaisesMessage(IntegrityError, "document_templates_one_active"),
            transaction.atomic(),
        ):
            DocumentTemplateFactory(tenant=self.tenant, code="tc", version=2)

        DocumentTemplateFactory(tenant=self.tenant, code="tc", version=1, locale="ur")
        DocumentTemplateFactory(
            tenant=self.tenant, code="tc", version=2, status=TemplateStatus.DRAFT
        )

    def test_a_version_number_is_used_once_per_code_and_locale(self) -> None:
        DocumentTemplateFactory(tenant=self.tenant, code="tc", status=TemplateStatus.DRAFT)

        with (
            self.assertRaisesMessage(IntegrityError, "document_templates_unique_version"),
            transaction.atomic(),
        ):
            DocumentTemplateFactory(tenant=self.tenant, code="tc", status=TemplateStatus.DRAFT)


class DocumentConstraintTests(CertificateModelTestCase):
    def test_a_document_names_the_subject_its_type_says(self) -> None:
        wrong = [
            {"subject_type": SubjectType.STUDENT},
            {"subject_type": SubjectType.STAFF, "student": self.student},
            {"subject_type": SubjectType.OTHER, "staff": self.staff},
            {"subject_type": SubjectType.STUDENT, "student": self.student, "staff": self.staff},
        ]
        for fields in wrong:
            with (
                self.subTest(fields=fields),
                self.assertRaisesMessage(IntegrityError, "generated_documents_subject_matches"),
                transaction.atomic(),
            ):
                GeneratedDocumentFactory(
                    tenant=self.tenant, document_template=self.student_template, **fields
                )

    def test_one_approval_row_per_level(self) -> None:
        document = self.student_document()
        step = {
            "tenant": self.tenant,
            "generated_document": document,
            "level": 1,
            "step_kind": STEP_ANY,
        }
        CertificateApproval.objects.create(**step)

        with (
            self.assertRaisesMessage(IntegrityError, "certificate_approvals_unique_level"),
            transaction.atomic(),
        ):
            CertificateApproval.objects.create(**step)

    def test_a_batch_has_one_document_per_person(self) -> None:
        def batch():
            return create_job(
                tenant_id=self.tenant.id, job_type="test", payload={}, actor_id=self.user.pk
            )

        for constraint, subject in (
            (
                ONE_PER_BATCH_STUDENT_CONSTRAINT,
                {"document_template": self.student_template, "student": self.student},
            ),
            (
                ONE_PER_BATCH_STAFF_CONSTRAINT,
                {
                    "document_template": self.staff_template,
                    "subject_type": SubjectType.STAFF,
                    "staff": self.staff,
                },
            ),
        ):
            with self.subTest(constraint):
                values = {"tenant": self.tenant, **subject}
                job = batch()
                GeneratedDocumentFactory(batch_job=job, **values)

                with (
                    self.assertRaisesMessage(IntegrityError, constraint),
                    transaction.atomic(),
                ):
                    GeneratedDocumentFactory(batch_job=job, **values)

                # Another batch, and documents of no batch or of a pruned one, never clash.
                GeneratedDocumentFactory(batch_job=batch(), **values)
                GeneratedDocumentFactory(batch_job=None, **values)
                GeneratedDocumentFactory(batch_job=None, **values)


class RegistryConstraintTests(CertificateModelTestCase):
    def test_registry_requires_approver_or_auto_approved(self) -> None:
        for approver, auto in ((None, False), (uuid.uuid4(), True)):
            with (
                self.subTest(approver=approver, auto=auto),
                self.assertRaisesMessage(IntegrityError, "issued_certificates_approver_or_auto"),
                transaction.atomic(),
            ):
                self.student_certificate(approved_by=approver, auto_approved=auto)

        self.student_certificate(approved_by=None, auto_approved=True)
        self.student_certificate(approved_by=uuid.uuid4(), auto_approved=False)

    def test_second_active_certificate_refused_even_with_null_session(self) -> None:
        tc = {
            "certificate_type": TemplateCategory.TRANSFER_CERTIFICATE,
            "one_per_session": True,
            "academic_session": None,
        }
        first = self.student_certificate(**tc)

        with (
            self.assertRaisesMessage(IntegrityError, "issued_certificates_one_active"),
            transaction.atomic(),
        ):
            self.student_certificate(**tc)

        # A flagged copy never blocks, and a revoked certificate frees the place.
        self.student_certificate(**tc, is_duplicate=True, original_certificate=first)
        first.status = CertificateStatus.REVOKED
        first.save(update_fields=["status"])
        self.student_certificate(**tc)

    def test_transfer_certificates_from_two_templates_are_still_one_type(self) -> None:
        tc = {
            "certificate_type": TemplateCategory.TRANSFER_CERTIFICATE,
            "one_per_session": True,
            "academic_session": AcademicSessionFactory(tenant=self.tenant),
        }
        self.student_certificate(**tc, template_code="tc")

        # The closing quote tells this constraint from the custom one.
        with (
            self.assertRaisesMessage(IntegrityError, '"issued_certificates_one_active"'),
            transaction.atomic(),
        ):
            self.student_certificate(**tc, template_code="tc-board")

    def test_custom_certificates_are_one_per_session_by_template_code(self) -> None:
        for session in (AcademicSessionFactory(tenant=self.tenant), None):
            with self.subTest(session=session):
                custom = {
                    "certificate_type": TemplateCategory.CUSTOM,
                    "one_per_session": True,
                    "academic_session": session,
                }
                self.student_certificate(**custom, template_code="sports")
                self.student_certificate(**custom, template_code="debate")

                with (
                    self.assertRaisesMessage(
                        IntegrityError, "issued_certificates_one_active_custom"
                    ),
                    transaction.atomic(),
                ):
                    self.student_certificate(**custom, template_code="sports")

    def test_two_staff_may_hold_the_same_letter_type_in_one_session(self) -> None:
        session = AcademicSessionFactory(tenant=self.tenant)
        other = StaffFactory(tenant=self.tenant, campus=self.campus)

        # The flag is on, so only the constraint's `student` condition lets these pass.
        self.staff_certificate(academic_session=session, one_per_session=True)
        self.staff_certificate(other, academic_session=session, one_per_session=True)

        self.assertEqual(IssuedCertificate.objects.count(), 2)

    def test_student_may_hold_two_bonafides(self) -> None:
        session = AcademicSessionFactory(tenant=self.tenant)

        self.student_certificate(academic_session=session)
        self.student_certificate(academic_session=session)

        self.assertEqual(IssuedCertificate.objects.count(), 2)

    def test_a_serial_number_is_used_once_per_school(self) -> None:
        self.student_certificate(serial_number="TC/2026/00001")

        with (
            self.assertRaisesMessage(IntegrityError, "issued_certificates_unique_serial"),
            transaction.atomic(),
        ):
            self.student_certificate(serial_number="TC/2026/00001")


class VerificationRouteTests(CertificateModelTestCase):
    def test_route_tenant_must_match_certificate_tenant(self) -> None:
        certificate = self.student_certificate()
        other = TenantFactory()

        # The key is DEFERRABLE INITIALLY DEFERRED, so it is checked here, not at INSERT.
        with (
            self.assertRaisesMessage(IntegrityError, "certificate_routes_certificate_tenant_fk"),
            transaction.atomic(),
        ):
            CertificateVerificationRoute.objects.create(
                code=certificate.verification_code, tenant=other, certificate=certificate
            )
            with connection.cursor() as cursor:
                cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")

    def test_route_of_the_certificates_own_tenant_is_accepted(self) -> None:
        certificate = self.student_certificate()

        CertificateVerificationRoute.objects.create(
            code=certificate.verification_code, tenant=self.tenant, certificate=certificate
        )
        with connection.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")

        self.assertEqual(
            CertificateVerificationRoute.objects.get(code=certificate.verification_code).tenant_id,
            self.tenant.id,
        )


class RecordScopeTests(CertificateModelTestCase):
    def test_class_teacher_scope_excludes_staff_documents(self) -> None:
        teacher = StaffFactory(tenant=self.tenant, campus=self.campus, user_id=self.user.pk)
        school_class = ClassFactory(tenant=self.tenant)
        session = AcademicSessionFactory(tenant=self.tenant)
        section = SectionFactory(
            tenant=self.tenant,
            school_class=school_class,
            campus=self.campus,
            class_teacher_staff_id=teacher.pk,
        )
        StudentEnrollmentFactory(
            tenant=self.tenant,
            student=self.student,
            academic_session=session,
            school_class=school_class,
            section=section,
        )
        unassigned = StudentFactory(tenant=self.tenant, campus=self.campus)
        mine = self.student_certificate()
        self.student_certificate(unassigned)
        # The teacher's own letter, and that of a member of staff who reports to them.
        self.staff_certificate(teacher)
        self.staff_certificate(
            StaffFactory(tenant=self.tenant, campus=self.campus, reports_to=teacher)
        )

        self.assertEqual(
            list(
                GeneratedDocument.filter_assigned_to_user(
                    GeneratedDocument.objects.all(), self.user
                )
            ),
            [mine.generated_document],
        )
        self.assertEqual(
            list(
                IssuedCertificate.filter_assigned_to_user(
                    IssuedCertificate.objects.all(), self.user
                )
            ),
            [mine],
        )

    def test_own_scope_is_the_student_and_the_portal_guardian(self) -> None:
        student_user = UserFactory(tenant=self.tenant)
        guardian_user = UserFactory(tenant=self.tenant)
        self.student.user_id = student_user.pk
        self.student.save(update_fields=["user_id"])
        StudentGuardianFactory(
            tenant=self.tenant,
            student=self.student,
            guardian=GuardianFactory(tenant=self.tenant, user_id=guardian_user.pk),
            has_portal_access=True,
        )
        mine = self.student_certificate()
        self.student_certificate(StudentFactory(tenant=self.tenant, campus=self.campus))
        self.staff_certificate()

        for user in (student_user, guardian_user):
            with self.subTest(user=user.pk):
                self.assertEqual(
                    list(
                        GeneratedDocument.filter_owned_by_user(
                            GeneratedDocument.objects.all(), user
                        )
                    ),
                    [mine.generated_document],
                )
                self.assertEqual(
                    list(
                        IssuedCertificate.filter_owned_by_user(
                            IssuedCertificate.objects.all(), user
                        )
                    ),
                    [mine],
                )

    def test_campus_scope_covers_students_and_staff_of_that_campus(self) -> None:
        elsewhere = CampusFactory(tenant=self.tenant)
        here = {self.student_certificate().pk, self.staff_certificate().pk}
        self.student_certificate(StudentFactory(tenant=self.tenant, campus=elsewhere))
        self.staff_certificate(StaffFactory(tenant=self.tenant, campus=elsewhere))

        certificates = IssuedCertificate.filter_by_campus(
            IssuedCertificate.objects.all(), [self.campus.pk]
        )
        documents = GeneratedDocument.filter_by_campus(
            GeneratedDocument.objects.all(), [self.campus.pk]
        )

        self.assertEqual(set(certificates.values_list("pk", flat=True)), here)
        self.assertEqual(
            set(documents.values_list("issued_certificate__pk", flat=True)),
            here,
        )
