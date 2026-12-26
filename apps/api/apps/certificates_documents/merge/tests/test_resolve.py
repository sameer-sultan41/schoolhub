"""Merge values come from the live record: which enrolment, which parents, which dates."""

from __future__ import annotations

import datetime

from django.utils import timezone

from apps.certificates_documents.documents.tests.base import (
    LEFT_ON,
    DocumentAPITestCase,
    field,
)
from apps.certificates_documents.merge.catalog import MERGE_FIELDS
from apps.certificates_documents.merge.resolve import resolve
from apps.certificates_documents.models import SubjectType, TemplateCategory
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    GuardianFactory,
    StudentGuardianFactory,
)
from apps.school_organization.tests.factories import DepartmentFactory
from apps.staff_management.tests.factories import DesignationFactory
from apps.student_management.models import (
    EnrollmentStatus,
    Relationship,
    TransferStatus,
    TransferType,
)
from apps.student_management.tests.factories import StudentTransferFactory
from core.api.exceptions import DomainRuleViolation
from core.tenancy.context import tenant_context

EVERY_STUDENT_FIELD = [
    key for key in MERGE_FIELDS if key.startswith(("student.", "session.", "campus.", "tenant."))
]


class ResolveTests(DocumentAPITestCase):
    def values(self, *keys: str, subject=None, **template) -> dict[str, str]:
        """The values of ``keys``, none of them required."""
        with tenant_context(self.tenant.id):
            return resolve(
                template=self.template(*(field(key, required=False) for key in keys), **template),
                subject=subject or self.student,
                manual={},
            )

    def guardian(self, relationship: str, first_name: str, **link):
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, first_name=first_name, last_name="Khan")
            return StudentGuardianFactory(
                tenant=self.tenant,
                student=self.student,
                guardian=guardian,
                relationship=relationship,
                **link,
            )

    def test_a_typed_value_is_bounded_here_too(self) -> None:
        template = self.template(field("manual.conduct"))
        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation) as refused,
        ):
            resolve(template=template, subject=self.student, manual={"manual.conduct": "x" * 501})

        self.assertEqual(set(refused.exception.detail), {"manual.conduct"})

    def test_every_student_field_comes_from_the_record(self) -> None:
        self.guardian(Relationship.FATHER, "Imran")
        self.guardian(Relationship.MOTHER, "Sana")
        with tenant_context(self.tenant.id):
            self.enrolment.roll_number = "17"
            self.enrolment.save(update_fields=["roll_number", "updated_at"])
        self.leave()

        self.assertEqual(
            self.values(*EVERY_STUDENT_FIELD),
            {
                "student.full_name": "Ayesha Khan",
                "student.admission_no": self.student.admission_number,
                "student.date_of_birth": "2015-06-01",
                "student.gender": self.student.get_gender_display(),
                "student.father_name": "Imran Khan",
                "student.mother_name": "Sana Khan",
                "student.class_name": self.school_class.name,
                "student.section_name": self.section.name,
                "student.roll_no": "17",
                "student.admission_date": "2026-04-01",
                "student.leaving_date": "2026-08-31",
                "session.name": self.session.name,
                "campus.name": self.campus.name,
                "tenant.name": self.tenant.name,
            },
        )

    def test_a_leaving_staff_members_post_department_and_last_day_are_read(self) -> None:
        with tenant_context(self.tenant.id):
            self.staff.designation = DesignationFactory(tenant=self.tenant, name="Head Teacher")
            self.staff.department = DepartmentFactory(tenant=self.tenant, name="Science")
            self.staff.exit_date = datetime.date(2026, 8, 31)
            self.staff.save(update_fields=["designation", "department", "exit_date", "updated_at"])

        values = self.values(
            "staff.designation",
            "staff.department",
            "staff.exit_date",
            subject=self.staff,
            subject_type=SubjectType.STAFF,
            category=TemplateCategory.STAFF_NOC,
        )

        self.assertEqual(
            values,
            {
                "staff.designation": "Head Teacher",
                "staff.department": "Science",
                "staff.exit_date": "2026-08-31",
            },
        )

    def test_a_staff_letter_reads_the_staff_record_and_the_current_session(self) -> None:
        with tenant_context(self.tenant.id):
            # Sessions list the latest start first, so this one would win without `is_current`.
            AcademicSessionFactory(
                tenant=self.tenant,
                start_date=datetime.date(2027, 4, 1),
                end_date=datetime.date(2028, 3, 31),
            )

        values = self.values(
            "staff.full_name",
            "staff.employee_number",
            "staff.designation",
            "staff.joining_date",
            "staff.employment_type",
            "session.name",
            "campus.name",
            subject=self.staff,
            subject_type=SubjectType.STAFF,
            category=TemplateCategory.STAFF_NOC,
        )

        self.assertEqual(
            values,
            {
                "staff.full_name": self.staff.full_name,
                "staff.employee_number": self.staff.employee_number,
                "staff.designation": "",
                "staff.joining_date": "2026-04-01",
                "staff.employment_type": self.staff.get_employment_type_display(),
                "session.name": self.session.name,
                "campus.name": self.campus.name,
            },
        )

    def test_guardian_link_removed_drops_father_name(self) -> None:
        link = self.guardian(Relationship.FATHER, "Imran")
        self.assertEqual(self.values("student.father_name"), {"student.father_name": "Imran Khan"})

        with tenant_context(self.tenant.id):
            link.deleted_at = timezone.now()
            link.save(update_fields=["deleted_at", "updated_at"])

        self.assertEqual(self.values("student.father_name"), {"student.father_name": ""})

    def test_a_removed_guardian_is_not_printed_either(self) -> None:
        link = self.guardian(Relationship.FATHER, "Imran")
        with tenant_context(self.tenant.id):
            link.guardian.deleted_at = timezone.now()
            link.guardian.save(update_fields=["deleted_at", "updated_at"])

        self.assertEqual(self.values("student.father_name"), {"student.father_name": ""})

    def test_the_primary_of_two_fathers_is_printed(self) -> None:
        self.guardian(Relationship.FATHER, "Older")
        self.guardian(Relationship.FATHER, "Primary", is_primary=True)

        self.assertEqual(
            self.values("student.father_name"), {"student.father_name": "Primary Khan"}
        )

    def test_the_active_enrolment_wins_over_a_later_one_that_ended(self) -> None:
        with tenant_context(self.tenant.id):
            later = AcademicSessionFactory(tenant=self.tenant)
        self.enrol(
            self.student,
            session=later,
            enrollment_date=datetime.date(2027, 4, 1),
            status=EnrollmentStatus.WITHDRAWN,
        )
        self.assertEqual(self.values("session.name"), {"session.name": self.session.name})

        self.leave()
        self.assertEqual(self.values("session.name"), {"session.name": later.name})

    def test_leaving_date_is_blank_until_the_student_leaves(self) -> None:
        with tenant_context(self.tenant.id):
            StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                transfer_type=TransferType.OUTGOING,
                status=TransferStatus.COMPLETED,
                effective_date=datetime.date(2026, 6, 15),
                decided_by=self.user.pk,
                decided_at=timezone.now(),
            )
        self.assertEqual(self.values("student.leaving_date"), {"student.leaving_date": ""})

        self.leave(EnrollmentStatus.TRANSFERRED_OUT)
        self.assertEqual(
            self.values("student.leaving_date"), {"student.leaving_date": LEFT_ON.isoformat()}
        )

        with tenant_context(self.tenant.id):
            self.enrolment.end_date = None
            self.enrolment.save(update_fields=["end_date", "updated_at"])
        self.assertEqual(
            self.values("student.leaving_date"), {"student.leaving_date": "2026-06-15"}
        )
