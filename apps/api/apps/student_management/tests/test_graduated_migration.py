"""`0009_graduated_students`: students who graduated before promotion recorded it.

Its functions are called with the current app registry and no schema editor, as the other data
steps are tested.
"""

from __future__ import annotations

import importlib
from datetime import date

from django.apps import apps as django_apps
from django.db import connection
from django.test import TestCase
from django.utils import timezone

from apps.academics.models import PromotionDecision, PromotionStatus
from apps.academics.tests.factories import StudentPromotionFactory
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
)
from apps.student_management.models import EnrollmentStatus as E
from apps.student_management.models import Student, StudentEnrollment
from apps.student_management.models import StudentStatus as S
from apps.student_management.tests.factories import StudentEnrollmentFactory, StudentFactory
from core.tenancy.context import TENANT_GUC, tenant_context


class GraduatedStudentsMigrationTests(TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.migration = importlib.import_module(
            "apps.student_management.migrations.0009_graduated_students"
        )

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.other_tenant = TenantFactory()

    def student(self, *enrollments: str, tenant=None, status: str = S.ACTIVE, **fields) -> Student:
        """A student with one enrollment a year, oldest first."""
        tenant = tenant or self.tenant
        with tenant_context(tenant.id):
            campus = CampusFactory(tenant=tenant)
            student = StudentFactory(tenant=tenant, campus=campus, status=status, **fields)
            for year, enrollment_status in enumerate(enrollments, start=2023):
                school_class = ClassFactory(tenant=tenant)
                StudentEnrollmentFactory(
                    tenant=tenant,
                    student=student,
                    academic_session=AcademicSessionFactory(
                        tenant=tenant,
                        start_date=date(year, 4, 1),
                        end_date=date(year + 1, 3, 31),
                    ),
                    school_class=school_class,
                    section=SectionFactory(tenant=tenant, school_class=school_class, campus=campus),
                    enrollment_date=date(year, 4, 1),
                    status=enrollment_status,
                )
        return student

    def reverted_graduation(self, *, executed: bool) -> Student:
        """A graduate with a reverted graduation batch, which ran first or never did."""
        student = self.student(E.GRADUATED)
        with tenant_context(self.tenant.id):
            enrollment = StudentEnrollment.objects.get(student=student)
            StudentPromotionFactory(
                tenant=self.tenant,
                student=student,
                from_enrollment=enrollment,
                from_academic_session=enrollment.academic_session,
                to_academic_session=AcademicSessionFactory(tenant=self.tenant),
                from_class=enrollment.school_class,
                decision=PromotionDecision.GRADUATED,
                status=PromotionStatus.REVERTED,
                executed_at=timezone.now() if executed else None,
            )
        return student

    def status_of(self, student: Student) -> str:
        with tenant_context(student.tenant_id):
            return Student.objects.values_list("status", flat=True).get(pk=student.pk)

    def test_only_students_whose_last_enrollment_graduated_are_marked(self) -> None:
        cases = {
            "graduate": (self.student(E.PROMOTED, E.GRADUATED), S.GRADUATED),
            "came back": (self.student(E.GRADUATED, E.ACTIVE), S.ACTIVE),
            "still in an older session": (self.student(E.ACTIVE, E.GRADUATED), S.ACTIVE),
            "came back, then was promoted": (self.student(E.GRADUATED, E.PROMOTED), S.ACTIVE),
            "graduation reverted": (self.reverted_graduation(executed=True), S.ACTIVE),
            "an unused batch reverted": (self.reverted_graduation(executed=False), S.GRADUATED),
            "never enrolled": (self.student(), S.ACTIVE),
            "withdrawn": (self.student(E.GRADUATED, status=S.WITHDRAWN), S.WITHDRAWN),
            "deleted": (self.student(E.GRADUATED, deleted_at=timezone.now()), S.ACTIVE),
        }

        self.migration.mark_graduates(django_apps, None)

        for name, (student, expected) in cases.items():
            with self.subTest(name):
                self.assertEqual(self.status_of(student), expected)

    def test_every_school_is_reached_and_the_binding_is_restored(self) -> None:
        graduates = [
            self.student(E.GRADUATED, tenant=tenant) for tenant in (self.tenant, self.other_tenant)
        ]

        with tenant_context(self.tenant.id):
            self.migration.mark_graduates(django_apps, None)
            with connection.cursor() as cursor:
                cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
                bound = cursor.fetchone()[0]

        self.assertEqual(bound, str(self.tenant.id))
        self.assertEqual([self.status_of(row) for row in graduates], [S.GRADUATED] * 2)

    def test_reversing_makes_graduates_active_and_leaves_other_leavers(self) -> None:
        graduates = [
            self.student(E.GRADUATED, tenant=tenant) for tenant in (self.tenant, self.other_tenant)
        ]
        withdrawn = self.student(E.WITHDRAWN, status=S.WITHDRAWN)
        self.migration.mark_graduates(django_apps, None)

        self.migration.unmark_graduates(django_apps, None)

        self.assertEqual([self.status_of(row) for row in graduates], [S.ACTIVE] * 2)
        self.assertEqual(self.status_of(withdrawn), S.WITHDRAWN)
