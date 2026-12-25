"""`GET /class-subjects` for a family: their own classes' curriculum, not the school's (§4)."""

from __future__ import annotations

from rest_framework import status

from apps.academics.tests.base import AcademicsAPITestCase
from apps.school_organization.tests.factories import (
    CampusFactory,
    ClassSubjectFactory,
    SubjectFactory,
    authenticate,
    grant,
)
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from apps.student_management.tests.factories import StudentGuardianFactory
from apps.student_management.tests.portal_helpers import (
    enrolled_student,
    linked_guardian,
    portal_account,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

VIEW = "academics.curriculum.view"


class FamilyCurriculumTests(AcademicsAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.student = enrolled_student(self.tenant, self.campus)
            self.guardian = linked_guardian(self.tenant, self.student)
            enrollment = StudentEnrollment.objects.get(student=self.student)
            self.shared = self.mapping(enrollment, campus=None)
            self.on_campus = self.mapping(enrollment, campus=self.campus)
            self.mapping(enrollment, campus=CampusFactory(tenant=self.tenant))
            # `self.curriculum`, from the base class, is another class's row.

            # A child who left, and one whose link no longer grants portal access.
            left = enrolled_student(self.tenant, self.campus)
            StudentEnrollment.objects.filter(student=left).update(status=EnrollmentStatus.WITHDRAWN)
            unlinked = enrolled_student(self.tenant, self.campus)
            for student, access in ((left, True), (unlinked, False)):
                StudentGuardianFactory(
                    tenant=self.tenant,
                    student=student,
                    guardian=self.guardian,
                    has_portal_access=access,
                )
                self.mapping(StudentEnrollment.objects.get(student=student), campus=None)

    def mapping(self, enrollment: StudentEnrollment, *, campus):
        return ClassSubjectFactory(
            tenant=self.tenant,
            academic_session=enrollment.academic_session,
            school_class=enrollment.school_class,
            subject=SubjectFactory(tenant=self.tenant),
            campus=campus,
        )

    def listed_ids(self, person) -> list[str]:
        with tenant_context(self.tenant.id):
            user = portal_account(person)
        grant(user, VIEW, scope=RecordScope.OWN)
        authenticate(self.client, user)
        response = self.client.get("/api/v1/class-subjects")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return sorted(row["id"] for row in response.json()["data"])

    def test_a_guardian_reads_only_the_curriculum_of_their_children(self) -> None:
        expected = sorted([str(self.shared.pk), str(self.on_campus.pk)])
        self.assertEqual(self.listed_ids(self.guardian), expected)

    def test_a_student_reads_only_their_own_curriculum(self) -> None:
        expected = sorted([str(self.shared.pk), str(self.on_campus.pk)])
        self.assertEqual(self.listed_ids(self.student), expected)
