"""An enrolled student, a staff member and a caller, for the `/generated-documents` tests."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.utils import timezone

from apps.certificates_documents.models import (
    DocumentTemplate,
    GeneratedDocument,
    SubjectType,
    TemplateCategory,
)
from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    ClassFactory,
    DocumentTemplateFactory,
    GeneratedDocumentFactory,
    SectionFactory,
    StaffFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    UserFactory,
    grant,
)
from apps.fees_finance.models import InvoiceStatus
from apps.fees_finance.tests.factories import FeeInvoiceFactory
from apps.student_management.models import EnrollmentStatus
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

DOCUMENTS = "/api/v1/generated-documents"
VIEW = "certificates.document.view"
GENERATE = "certificates.document.generate"
STUDENT_VIEW = "students.student.view"
STAFF_VIEW = "staff.staff.view"
PREPARER_KEYS = (VIEW, GENERATE, STUDENT_VIEW, STAFF_VIEW)
LEFT_ON = datetime.date(2026, 8, 31)


def field(key: str, *, required: bool = True) -> dict:
    """One declared merge field, as a template stores it."""
    return {
        "key": key,
        "label": key,
        "source": "manual" if key.startswith("manual.") else "record",
        "required": required,
        "requester_may_fill": False,
    }


class DocumentAPITestCase(CertificatesAPITestCase):
    """`self.user` holds no key until a test, or its class, grants one."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.session = AcademicSessionFactory(tenant=self.tenant, is_current=True)
            self.school_class = ClassFactory(tenant=self.tenant)
            self.section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus
            )
            self.student = StudentFactory(
                tenant=self.tenant, campus=self.campus, first_name="Ayesha", last_name="Khan"
            )
        self.enrolment = self.enrol(self.student)

    def enrol(self, student, *, section=None, session=None, **values):
        with tenant_context(self.tenant.id):
            return StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=session or self.session,
                school_class=self.school_class,
                section=section or self.section,
                **values,
            )

    def forget_enrolment(self) -> None:
        with tenant_context(self.tenant.id):
            self.enrolment.deleted_at = timezone.now()
            self.enrolment.save(update_fields=["deleted_at", "updated_at"])

    def leave(self, status: str = EnrollmentStatus.WITHDRAWN) -> None:
        with tenant_context(self.tenant.id):
            self.enrolment.status = status
            self.enrolment.end_date = LEFT_ON
            self.enrolment.save(update_fields=["status", "end_date", "updated_at"])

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

    def template(self, *fields: dict, **values) -> DocumentTemplate:
        """An active template declaring ``fields``, or the student's name alone."""
        if fields:
            values["merge_fields"] = list(fields)
        with tenant_context(self.tenant.id):
            return DocumentTemplateFactory(tenant=self.tenant, **values)

    def staff_template(self, **values) -> DocumentTemplate:
        return self.template(
            field("staff.full_name"),
            category=TemplateCategory.STAFF_NOC,
            subject_type=SubjectType.STAFF,
            body_html="<p>{{staff.full_name}}</p>",
            **values,
        )

    def other_template(self) -> DocumentTemplate:
        return self.template(
            field("tenant.name"),
            category=TemplateCategory.CUSTOM,
            subject_type=SubjectType.OTHER,
            body_html="<p>{{tenant.name}}</p>",
        )

    def document(self, template: DocumentTemplate | None = None, **values) -> GeneratedDocument:
        template = template or self.template()
        if template.subject_type == SubjectType.STUDENT:
            values.setdefault("student", self.student)
        with tenant_context(self.tenant.id):
            return GeneratedDocumentFactory(
                tenant=self.tenant,
                document_template=template,
                subject_type=template.subject_type,
                **values,
            )

    def class_teacher(self):
        """A user holding the preparer keys for the section they teach only, and their staff row."""
        user = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            teacher = StaffFactory(tenant=self.tenant, campus=self.campus, user_id=user.pk)
            self.section.class_teacher_staff_id = teacher.pk
            self.section.save(update_fields=["class_teacher_staff_id", "updated_at"])
        grant(user, *PREPARER_KEYS, scope=RecordScope.ASSIGNED)
        return user, teacher

    def outsider(self):
        """An enrolled student of the same campus, in a section nobody class-teaches."""
        with tenant_context(self.tenant.id):
            section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus
            )
            student = StudentFactory(tenant=self.tenant, campus=self.campus)
        self.enrol(student, section=section)
        return student

    def create(self, template: DocumentTemplate, *, client=None, **body):
        """Post a draft, about `self.student` when the template is about a student."""
        if template.subject_type == SubjectType.STUDENT:
            body.setdefault("student_id", str(self.student.pk))
        return (client or self.client).post(
            DOCUMENTS, {"document_template_id": str(template.pk), **body}, format="json"
        )

    def edit(self, document: GeneratedDocument, body: dict, *, client=None):
        return (client or self.client).patch(f"{DOCUMENTS}/{document.pk}", body, format="json")

    def cancel(self, document: GeneratedDocument, *, client=None, **body):
        return (client or self.client).post(
            f"{DOCUMENTS}/{document.pk}:cancel", body, format="json"
        )

    def preview(self, document: GeneratedDocument, *, client=None):
        return (client or self.client).get(f"{DOCUMENTS}/{document.pk}:preview")

    def stored(self, document_id) -> GeneratedDocument:
        with tenant_context(self.tenant.id):
            return GeneratedDocument.objects.get(pk=document_id)

    def document_count(self) -> int:
        with tenant_context(self.tenant.id):
            return GeneratedDocument.objects.count()

    def assert_refused(self, response, *fields: str) -> None:
        """A 422 whose errors are on exactly ``fields``."""
        self.assertEqual(response.status_code, 422, response.json())
        self.assertEqual(self.field_errors(response), set(fields))
