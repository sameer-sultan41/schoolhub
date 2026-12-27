"""Imports running at the same time as each other, or as an enrolment."""

from __future__ import annotations

from collections.abc import Callable

from django.test import TransactionTestCase

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from apps.student_management.models import Guardian, Student, StudentEnrollment
from apps.student_management.services import enroll_student
from apps.student_management.student_imports.columns import IMPORT_PERMISSION
from apps.student_management.student_imports.plan import SECTION_FULL
from apps.student_management.student_imports.save import RowOutcome
from apps.student_management.student_imports.tests.base import ImportSchoolMixin, child
from apps.student_management.tests.factories import (
    EmergencyContactFactory,
    GuardianFactory,
    StudentFactory,
    StudentGuardianFactory,
)
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import RaceMixin


class ImportRaceTests(RaceMixin, ImportSchoolMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            grant(self.user, IMPORT_PERMISSION)
        self.build_school()

    def importing(self, row: dict[str, str]) -> Callable[[], RowOutcome]:
        """Saves the row. Its file is planned now, before the other side has saved anything."""
        plan = self.plan(row)
        saver = self.saver(plan)
        (ready,) = plan.ready
        return lambda: saver.save(ready)

    def test_two_imports_share_one_new_guardian(self) -> None:
        outcome = self.race(self.importing({}), self.importing(child("Bilal")))

        self.assertEqual(outcome, RowOutcome())
        with tenant_atomic(self.tenant.id):
            self.assertEqual((Student.objects.count(), Guardian.objects.count()), (2, 1))

    def test_the_same_file_twice_at_once(self) -> None:
        outcome = self.race(self.importing({}), self.importing({}))

        self.assertIsNotNone(outcome.skipped)
        with tenant_atomic(self.tenant.id):
            self.assertEqual((Student.objects.count(), Guardian.objects.count()), (1, 1))

    def test_an_enrolment_takes_the_last_seat_during_an_import(self) -> None:
        with tenant_atomic(self.tenant.id):
            self.section.capacity = 1
            self.section.save(update_fields=["capacity"])
            student = StudentFactory(tenant=self.tenant, campus=self.campus, first_name="Sana")
            StudentGuardianFactory(
                tenant=self.tenant, student=student, guardian=GuardianFactory(tenant=self.tenant)
            )
            EmergencyContactFactory(tenant=self.tenant, student=student)

        def enroll() -> None:
            enroll_student(
                student=student,
                academic_session=self.session,
                school_class=self.grade,
                section=self.section,
                enrollment_date=self.session.start_date,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )

        outcome = self.race(enroll, self.importing({}))

        self.assertEqual(outcome.error.issue, SECTION_FULL)
        with tenant_atomic(self.tenant.id):
            self.assertEqual((Student.objects.count(), StudentEnrollment.objects.count()), (1, 1))
