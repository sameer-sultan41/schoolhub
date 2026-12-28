"""What executing and reverting a graduation does to the student's own record."""

from __future__ import annotations

from rest_framework import status

from apps.academics.promotions import services
from apps.academics.promotions.tests.test_promotion import PREPARE_KEYS, PromotionTestCase
from apps.academics.tests.factories import AcademicSessionFactory, SectionFactory, authenticate
from apps.platform_admin.subscriptions.services import start_trial
from apps.platform_admin.tests.base import make_plan
from apps.platform_admin.usage.services import count_students
from apps.school_organization.models import SessionStatus
from apps.student_management.models import (
    EnrollmentStatus,
    Student,
    StudentEnrollment,
    StudentStatus,
)
from apps.student_management.services import enroll_student, record_graduation
from apps.student_management.tests.factories import StudentEnrollmentFactory
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class GraduationStatusTests(PromotionTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.top_section = SectionFactory(
                tenant=self.tenant, school_class=self.next_class, campus=self.campus
            )
        # In the top class, so the default proposal graduates them.
        self.graduate = self.enroll_classmate(self.next_class, self.top_section)

    def execute_graduation(self) -> str:
        """Run the top class's batch; the preparer is signed in again afterwards."""
        self.allow(*PREPARE_KEYS)
        batch_id = self.create_batch(school_class=self.next_class)
        self.assertEqual(self.transition(batch_id, "submit").status_code, status.HTTP_200_OK)
        authenticate(self.client, self.second_user("academics.promotion.approve"))
        self.assertEqual(self.transition(batch_id, "approve").status_code, status.HTTP_200_OK)
        report = services.execute_batch(
            batch_id=batch_id, tenant_id=self.tenant.id, actor_id=self.user.pk
        )
        self.assertEqual(report["graduated"], [{"student_id": str(self.graduate.pk)}], report)
        authenticate(self.client, self.user)
        return batch_id

    def enrolled_in(self, session) -> None:
        """An enrollment in ``session`` as well, made before the batch runs."""
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.graduate,
                academic_session=session,
                school_class=self.next_class,
                section=self.top_section,
            )

    def enroll_again(self, session) -> None:
        with tenant_context(self.tenant.id):
            enroll_student(
                student=Student.objects.get(pk=self.graduate.pk),
                academic_session=session,
                school_class=self.next_class,
                section=self.top_section,
                enrollment_date=session.start_date,
                actor_id=self.user.pk,
                tenant_id=self.tenant.id,
            )

    def third_session(self):
        with tenant_context(self.tenant.id):
            return AcademicSessionFactory(tenant=self.tenant)

    def limit_students(self, limit: int) -> None:
        start_trial(
            self.tenant,
            make_plan(
                limits={"students": limit},
                enabled_modules=["module.students", "module.academics", "module.school"],
            ),
            actor_id=None,
        )

    def assert_record(self, student_status: str, enrollment_status: str) -> None:
        with tenant_context(self.tenant.id):
            self.assertEqual(Student.objects.get(pk=self.graduate.pk).status, student_status)
            enrollment = StudentEnrollment.objects.get(
                student=self.graduate, academic_session=self.session
            )
        self.assertEqual(enrollment.status, enrollment_status)
        self.assertEqual(
            enrollment.end_date,
            None if enrollment_status == EnrollmentStatus.ACTIVE else self.session.end_date,
        )

    def assert_still_graduated(self) -> None:
        self.assert_record(StudentStatus.GRADUATED, EnrollmentStatus.GRADUATED)

    def test_graduating_is_recorded_audited_and_no_longer_counted(self) -> None:
        with tenant_context(self.tenant.id):
            self.assertEqual(count_students(self.tenant.id), 2)

        self.execute_graduation()

        self.assert_still_graduated()
        with tenant_context(self.tenant.id):
            self.assertEqual(count_students(self.tenant.id), 1)
            self.assertTrue(
                AuditLog.objects.filter(
                    resource_id=self.graduate.pk,
                    actor_id=self.user.pk,
                    after={"status": "graduated", "previous_status": "active"},
                ).exists()
            )

    def test_a_student_still_enrolled_elsewhere_stays_active_and_can_be_reverted(self) -> None:
        self.enrolled_in(self.third_session())
        batch_id = self.execute_graduation()
        self.assert_record(StudentStatus.ACTIVE, EnrollmentStatus.GRADUATED)
        # Full: this student is counted already, so reopening their enrollment adds nobody.
        self.limit_students(2)

        response = self.transition(batch_id, "revert")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assert_record(StudentStatus.ACTIVE, EnrollmentStatus.ACTIVE)

    def test_an_enrollment_older_than_the_graduation_does_not_block_a_revert(self) -> None:
        self.enrolled_in(self.next_session)
        batch_id = self.execute_graduation()

        response = self.transition(batch_id, "revert")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assert_record(StudentStatus.ACTIVE, EnrollmentStatus.ACTIVE)

    def test_reverting_brings_the_graduate_back_to_their_class(self) -> None:
        batch_id = self.execute_graduation()

        response = self.transition(batch_id, "revert")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assert_record(StudentStatus.ACTIVE, EnrollmentStatus.ACTIVE)
        with tenant_context(self.tenant.id):
            audit = AuditLog.objects.get(
                resource_id=self.graduate.pk, after__reverted_promotion_batch_id=batch_id
            )
        self.assertEqual(audit.actor_id, self.user.pk)
        self.assertEqual(
            audit.after,
            {
                "status": "active",
                "previous_status": "graduated",
                "reverted_promotion_batch_id": batch_id,
                "reopened_academic_session_id": str(self.session.pk),
            },
        )

    def test_reverting_is_refused_once_the_graduate_has_come_back_and_graduated_again(self) -> None:
        batch_id = self.execute_graduation()
        third_session = self.third_session()
        self.enroll_again(third_session)
        with tenant_context(self.tenant.id):
            StudentEnrollment.objects.filter(academic_session=third_session).update(
                status=EnrollmentStatus.GRADUATED
            )
            record_graduation(
                student=Student.objects.get(pk=self.graduate.pk), actor_id=self.user.pk
            )

        response = self.transition(batch_id, "revert")

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assert_still_graduated()

    def test_reverting_is_refused_once_the_student_has_left_since(self) -> None:
        batch_id = self.execute_graduation()
        with tenant_context(self.tenant.id):
            Student.objects.filter(pk=self.graduate.pk).update(status=StudentStatus.WITHDRAWN)

        response = self.transition(batch_id, "revert")

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assert_record(StudentStatus.WITHDRAWN, EnrollmentStatus.GRADUATED)

    def test_reverting_into_a_closed_session_is_refused(self) -> None:
        batch_id = self.execute_graduation()
        with tenant_context(self.tenant.id):
            self.session.status = SessionStatus.CLOSED
            self.session.save(update_fields=["status"])

        response = self.transition(batch_id, "revert")

        self.assertEqual(
            response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, response.json()
        )
        self.assert_still_graduated()

    def test_reverting_past_the_plan_limit_is_refused(self) -> None:
        batch_id = self.execute_graduation()
        self.limit_students(1)

        response = self.transition(batch_id, "revert")

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assertEqual(response.json()["error"]["code"], "quota_exceeded")
        self.assert_still_graduated()

    def test_enrolling_a_graduate_again_makes_them_current_and_ends_the_revert(self) -> None:
        batch_id = self.execute_graduation()

        self.enroll_again(self.next_session)

        self.assert_record(StudentStatus.ACTIVE, EnrollmentStatus.GRADUATED)
        response = self.transition(batch_id, "revert")
        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        self.assert_record(StudentStatus.ACTIVE, EnrollmentStatus.GRADUATED)
