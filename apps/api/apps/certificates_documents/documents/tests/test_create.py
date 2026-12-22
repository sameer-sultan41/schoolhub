"""`POST /generated-documents`: who may be given which document, and what the draft stores."""

from __future__ import annotations

import datetime
from decimal import Decimal

from apps.certificates_documents.documents.services import MAX_PURPOSE_LENGTH, create_draft
from apps.certificates_documents.documents.tests.base import (
    PREPARER_KEYS,
    DocumentAPITestCase,
    field,
)
from apps.certificates_documents.models import (
    CertificateStatus,
    DocumentStatus,
    SubjectType,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    IssuedCertificateFactory,
    configure_certificates,
    disable_feature,
    enable_feature,
)
from apps.fees_finance.models import InvoiceStatus
from apps.fees_finance.tests.factories import FeeInvoiceFactory
from apps.student_management.models import EnrollmentStatus
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context

FEES = "module.fees_finance"


class CreateDraftTests(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS)

    def test_a_draft_stores_its_values_its_preparer_and_an_audit_row(self) -> None:
        template = self.template(
            field("student.full_name"),
            field("document.date"),
            field("document.purpose"),
            field("manual.conduct"),
        )

        response = self.create(
            template, purpose="Visa application", manual={"manual.conduct": "Good"}
        )

        self.assertEqual(response.status_code, 201, response.json())
        data = response.json()["data"]
        values = {
            "student.full_name": "Ayesha Khan",
            "document.purpose": "Visa application",
            "manual.conduct": "Good",
        }
        self.assertEqual(data["merge_data"], values)
        self.assertEqual(data["subject_name"], "Ayesha Khan")
        self.assertEqual(data["template_code"], template.code)
        document = self.stored(data["id"])
        self.assertEqual(document.status, DocumentStatus.DRAFT)
        self.assertEqual(document.merge_data, values)
        self.assertEqual(document.purpose, "Visa application")
        self.assertEqual(document.student_id, self.student.pk)
        self.assertEqual(document.preparer_ids, [self.user.pk])
        self.assertEqual(document.created_by, self.user.pk)
        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="create", resource_id=document.pk)
        self.assertEqual(log.actor_id, self.user.pk)

    def test_a_bearer_token_alone_is_enough(self) -> None:
        response = self.create(self.template(), client=self.bearer_client())

        self.assertEqual(response.status_code, 201, response.json())

    def test_only_active_template_generates(self) -> None:
        for state in TemplateStatus.values:
            with self.subTest(status=state):
                response = self.create(self.template(code=f"code-{state}", status=state))

                if state == TemplateStatus.ACTIVE:
                    self.assertEqual(response.status_code, 201, response.json())
                else:
                    self.assert_refused(response, "document_template_id")
        self.assertEqual(self.document_count(), 1)

    def test_missing_required_fields_are_all_named(self) -> None:
        template = self.template(
            field("student.full_name"),
            field("student.father_name"),
            field("student.mother_name", required=False),
            field("document.purpose"),
            field("manual.conduct"),
        )

        response = self.create(template)

        self.assert_refused(response, "student.father_name", "purpose", "manual.conduct")
        self.assertEqual(self.document_count(), 0)

    def test_a_purpose_that_is_too_long_is_named_like_a_missing_one(self) -> None:
        response = self.create(self.template(), purpose="x" * (MAX_PURPOSE_LENGTH + 1))

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.field_errors(response), {"purpose"})

    def test_a_manual_value_must_be_declared_and_short(self) -> None:
        template = self.template(field("manual.conduct"))

        undeclared = self.create(template, manual={"manual.conduct": "Good", "manual.rank": "1"})
        a_record_field = self.create(
            template, manual={"manual.conduct": "Good", "student.full_name": "Someone Else"}
        )
        longest = self.create(template, manual={"manual.conduct": "x" * 500})
        too_long = self.create(template, manual={"manual.conduct": "x" * 501})

        self.assert_refused(undeclared, "manual")
        self.assert_refused(a_record_field, "manual")
        self.assertEqual(longest.status_code, 201, longest.json())
        self.assertEqual(too_long.status_code, 400, too_long.json())

    def test_the_service_bounds_the_purpose_itself(self) -> None:
        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation) as refused,
        ):
            create_draft(
                template=self.template(),
                subject=self.student,
                manual={},
                purpose="x" * 301,
                actor_id=self.user.pk,
            )

        self.assertEqual(set(refused.exception.detail), {"purpose"})

    def test_the_subject_must_be_the_kind_the_template_is_about(self) -> None:
        student, staff = str(self.student.pk), str(self.staff.pk)
        both = {"student_id", "staff_id"}
        for name, template, body, refused in (
            ("staff for a student", self.template(), {"student_id": None, "staff_id": staff}, both),
            ("nobody for a student", self.template(), {"student_id": None}, {"student_id"}),
            ("both", self.template(), {"staff_id": staff}, {"staff_id"}),
            ("student for staff", self.staff_template(), {"student_id": student}, both),
            ("student for neither", self.other_template(), {"student_id": student}, {"student_id"}),
        ):
            with self.subTest(name):
                self.assert_refused(self.create(template, **body), *refused)
        self.assertEqual(self.document_count(), 0)

    def test_a_letter_to_staff_and_a_document_about_nobody(self) -> None:
        letter = self.create(self.staff_template(), staff_id=str(self.staff.pk))
        other = self.create(self.other_template())

        self.assertEqual(letter.status_code, 201, letter.json())
        self.assertEqual(letter.json()["data"]["subject_name"], self.staff.full_name)
        self.assertEqual(letter.json()["data"]["subject_type"], SubjectType.STAFF)
        self.assertEqual(other.status_code, 201, other.json())
        self.assertEqual(other.json()["data"]["merge_data"], {"tenant.name": self.tenant.name})
        self.assertEqual(other.json()["data"]["subject_name"], "")


class TransferCertificateTests(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS)
        enable_feature(self.tenant, FEES)
        self.tc = self.template(category=TemplateCategory.TRANSFER_CERTIFICATE)

    def owe(self, status: str = InvoiceStatus.ISSUED) -> None:
        with tenant_context(self.tenant.id):
            FeeInvoiceFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                status=status,
                # Not due for years: an issued invoice counts all the same.
                due_date=datetime.date(2099, 1, 1),
                subtotal=Decimal("750.00"),
            )

    def test_an_enrolled_student_is_refused(self) -> None:
        self.assert_refused(self.create(self.tc), "student_id")

    def test_a_student_who_left_and_came_back_is_refused(self) -> None:
        self.leave()
        with tenant_context(self.tenant.id):
            earlier = AcademicSessionFactory(tenant=self.tenant)
        # Enrolled earlier than the ended row, so only the active status can decide this.
        self.enrol(self.student, session=earlier, enrollment_date=datetime.date(2025, 4, 1))

        self.assert_refused(self.create(self.tc), "student_id")

    def test_a_student_never_enrolled_is_refused(self) -> None:
        self.forget_enrolment()

        self.assert_refused(self.create(self.tc), "student_id")

    def test_graduate_may_get_transfer_certificate(self) -> None:
        for state in (
            EnrollmentStatus.GRADUATED,
            EnrollmentStatus.WITHDRAWN,
            EnrollmentStatus.TRANSFERRED_OUT,
        ):
            with self.subTest(status=state):
                self.leave(state)

                response = self.create(self.tc)

                self.assertEqual(response.status_code, 201, response.json())

    def test_transfer_certificate_refused_with_dues(self) -> None:
        self.leave()
        self.owe()

        response = self.create(self.tc)

        self.assert_refused(response, "student_id")
        self.assertNotIn("750.00", response.content.decode())
        # Dues hold back a transfer certificate only.
        self.assertEqual(self.create(self.template()).status_code, 201)

    def test_dues_check_skipped_when_setting_or_fees_module_off(self) -> None:
        self.leave()
        self.owe()

        configure_certificates(self.tenant, tc_requires_clear_dues=False)
        setting_off = self.create(self.tc)
        configure_certificates(self.tenant, tc_requires_clear_dues=True)
        both_on = self.create(self.tc)
        disable_feature(self.tenant, FEES)
        module_off = self.create(self.tc)

        self.assertEqual(setting_off.status_code, 201, setting_off.json())
        self.assert_refused(both_on, "student_id")
        self.assertEqual(module_off.status_code, 201, module_off.json())

    def test_draft_invoices_are_not_dues(self) -> None:
        self.leave()
        self.owe(InvoiceStatus.DRAFT)

        self.assertEqual(self.create(self.tc).status_code, 201)


class OnePerSessionTests(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS)

    def issue(self, template, **values):
        document = self.document(template, status=DocumentStatus.ISSUED)
        with tenant_context(self.tenant.id):
            return IssuedCertificateFactory(
                tenant=self.tenant,
                generated_document=document,
                student=self.student,
                certificate_type=template.category,
                template_code=template.code,
                one_per_session=True,
                **{"academic_session": self.session, **values},
            )

    def test_a_second_in_the_session_is_refused_until_the_first_is_revoked(self) -> None:
        template = self.template(one_per_session=True)
        certificate = self.issue(template)

        self.assert_refused(self.create(template), "student_id")

        with tenant_context(self.tenant.id):
            certificate.status = CertificateStatus.REVOKED
            certificate.save(update_fields=["status"])
        self.assertEqual(self.create(template).status_code, 201)

    def test_another_session_or_an_unlimited_template_is_allowed(self) -> None:
        limited = self.template(one_per_session=True)
        with tenant_context(self.tenant.id):
            earlier = AcademicSessionFactory(tenant=self.tenant)
        self.issue(limited, academic_session=earlier)

        self.assertEqual(self.create(limited).status_code, 201)

        self.issue(limited)
        self.assertEqual(self.create(self.template()).status_code, 201)

    def test_custom_certificates_are_told_apart_by_template_code(self) -> None:
        sports, music = (
            self.template(code=code, category=TemplateCategory.CUSTOM, one_per_session=True)
            for code in ("sports", "music")
        )
        self.issue(sports)

        self.assert_refused(self.create(sports), "student_id")
        self.assertEqual(self.create(music).status_code, 201)

    def test_a_student_with_no_session_gets_one_too(self) -> None:
        template = self.template(one_per_session=True)
        self.forget_enrolment()
        self.issue(template, academic_session=None)

        self.assert_refused(self.create(template), "student_id")
