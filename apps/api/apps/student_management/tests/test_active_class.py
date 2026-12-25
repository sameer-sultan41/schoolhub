"""Who counts as an active student, and which class they are in."""

from __future__ import annotations

from datetime import date

from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    ClassFactory,
    SectionFactory,
)
from apps.student_management.models import EnrollmentStatus, Student, StudentStatus
from apps.student_management.services import active_students
from apps.student_management.tests.base import StudentManagementAPITestCase
from apps.student_management.tests.factories import StudentEnrollmentFactory, StudentFactory
from core.tenancy.context import tenant_context


class ActiveStudentsTests(StudentManagementAPITestCase):
    def student(self, **fields) -> Student:
        with tenant_context(self.tenant.id):
            return StudentFactory(tenant=self.tenant, campus=self.campus, **fields)

    def enrol(self, student: Student, class_name: str, **fields) -> None:
        with tenant_context(self.tenant.id):
            school_class = ClassFactory(tenant=self.tenant, name=class_name)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=AcademicSessionFactory(tenant=self.tenant),
                school_class=school_class,
                section=SectionFactory(
                    tenant=self.tenant, school_class=school_class, campus=self.campus
                ),
                **fields,
            )

    def active(self) -> list[tuple[str, str]]:
        with tenant_context(self.tenant.id):
            students = active_students().order_by("first_name")
            return list(students.values_list("first_name", "active_class_name"))

    def test_only_active_students_in_a_class(self) -> None:
        self.enrol(self.student(first_name="Active"), "One")
        self.student(first_name="Unplaced")
        self.enrol(self.student(first_name="Graduate"), "Two", status=EnrollmentStatus.GRADUATED)
        self.enrol(self.student(first_name="Left", status=StudentStatus.WITHDRAWN), "Three")

        self.assertEqual(self.active(), [("Active", "One")])

    def test_student_with_two_active_enrollments_is_in_the_newest_class_once(self) -> None:
        student = self.student(first_name="Twice")
        for name, day in (("Old", date(2025, 4, 1)), ("New", date(2026, 4, 1))):
            self.enrol(student, name, enrollment_date=day)

        self.assertEqual(self.active(), [("Twice", "New")])
