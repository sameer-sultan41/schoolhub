"""What closing a session asks about first, with the modules' real checks (ADR-0064)."""

from __future__ import annotations

import uuid

from django.utils import timezone
from rest_framework import status

from apps.academics.models import PromotionDecision, PromotionStatus, StudentPromotion
from apps.academics.tests.factories import enable_feature
from apps.examinations.models import Exam, ExamStatus
from apps.examinations.tests.factories import ExamFactory, complete_scale, disable_feature
from apps.school_organization.models import SessionStatus
from apps.school_organization.tests.base import SchoolOrganizationAPITestCase
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from apps.student_management.tests.factories import StudentEnrollmentFactory, StudentFactory
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class CloseReadinessTests(SchoolOrganizationAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("school.academic-session.view", "school.academic-session.close")
        for key in ("module.academics", "module.examinations"):
            enable_feature(self.tenant, key)
        with tenant_context(self.tenant.id):
            self.session = AcademicSessionFactory(tenant=self.tenant, status=SessionStatus.ACTIVE)
            self.grade = ClassFactory(tenant=self.tenant, level=6)
        with tenant_context(self.tenant.id):
            self.scale = complete_scale(self.tenant)
        self.url = f"/api/v1/academic-sessions/{self.session.pk}"

    def enroll(self, enrollment_status: str = EnrollmentStatus.ACTIVE) -> StudentEnrollment:
        with tenant_context(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
            return StudentEnrollmentFactory(
                tenant=self.tenant,
                student=StudentFactory(tenant=self.tenant, campus=campus),
                academic_session=self.session,
                school_class=self.grade,
                section=SectionFactory(tenant=self.tenant, school_class=self.grade, campus=campus),
                status=enrollment_status,
            )

    def propose(self, enrollment: StudentEnrollment, batch_id: uuid.UUID, state: str) -> None:
        with tenant_context(self.tenant.id):
            StudentPromotion.objects.create(
                tenant=self.tenant,
                batch_id=batch_id,
                student=enrollment.student,
                from_enrollment=enrollment,
                from_academic_session=self.session,
                to_academic_session=AcademicSessionFactory(tenant=self.tenant),
                from_class=self.grade,
                decision=PromotionDecision.GRADUATED,
                status=state,
            )

    def make_exam(self, **fields) -> Exam:
        with tenant_context(self.tenant.id):
            return ExamFactory(
                tenant=self.tenant,
                academic_session=self.session,
                grading_scale=self.scale,
                **fields,
            )

    def unfinished(self) -> dict[str, dict]:
        response = self.client.get(f"{self.url}/close-readiness")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return {item["code"]: item for item in response.json()["data"]["unfinished"]}

    def close(self, body: dict | None = None):
        return self.client.post(f"{self.url}:close", body or {}, format="json")

    def test_a_batch_counts_once_however_many_students_it_has(self) -> None:
        batch_id = uuid.uuid4()
        self.propose(self.enroll(EnrollmentStatus.RETAINED), batch_id, PromotionStatus.APPROVED)
        self.propose(self.enroll(EnrollmentStatus.RETAINED), batch_id, PromotionStatus.APPROVED)

        unfinished = self.unfinished()

        self.assertEqual(set(unfinished), {"pending_promotions"})
        self.assertEqual(unfinished["pending_promotions"]["count"], 1)
        self.assertEqual(unfinished["pending_promotions"]["names"], [self.grade.name])

    def test_a_finished_or_withdrawn_batch_is_not_pending(self) -> None:
        for state in (PromotionStatus.EXECUTED, PromotionStatus.REVERTED):
            self.propose(self.enroll(EnrollmentStatus.PROMOTED), uuid.uuid4(), state)

        self.assertEqual(self.unfinished(), {})

    def test_students_still_enrolled_are_counted(self) -> None:
        self.enroll()
        self.enroll()
        self.enroll(EnrollmentStatus.PROMOTED)

        unfinished = self.unfinished()

        self.assertEqual(set(unfinished), {"students_not_promoted"})
        self.assertEqual(unfinished["students_not_promoted"]["count"], 2)
        self.assertEqual(unfinished["students_not_promoted"]["names"], [])

    def test_a_deleted_student_is_not_left_to_promote(self) -> None:
        student = self.enroll().student
        with tenant_context(self.tenant.id):
            student.deleted_at = timezone.now()
            student.save(update_fields=["deleted_at"])

        self.assertEqual(self.unfinished(), {})

    def test_only_exams_without_published_results_are_named(self) -> None:
        self.make_exam(name="Annual", status=ExamStatus.APPROVED)
        self.make_exam(name="Midterm", status=ExamStatus.PUBLISHED)

        self.assertEqual(self.unfinished()["unpublished_results"]["names"], ["Annual"])

    def test_the_first_five_exams_are_named_and_all_are_counted(self) -> None:
        for number in range(6):
            self.make_exam(name=f"Test {number}")

        item = self.unfinished()["unpublished_results"]

        self.assertEqual(item["count"], 6)
        self.assertEqual(item["names"], [f"Test {number}" for number in range(5)])

    def test_a_module_that_is_off_reports_nothing(self) -> None:
        self.enroll()
        self.make_exam()
        disable_feature(self.tenant, "module.academics")
        self.assertEqual(set(self.unfinished()), {"unpublished_results"})

        disable_feature(self.tenant, "module.examinations")
        self.assertEqual(self.unfinished(), {})

    def test_closing_asks_first_then_records_what_was_acknowledged(self) -> None:
        self.enroll()

        refused = self.close()

        self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, refused.json())
        self.assertEqual(refused.json()["error"]["details"][0]["field"], "acknowledge_unfinished")
        self.assertEqual(
            refused.json()["error"]["meta"]["unfinished"], list(self.unfinished().values())
        )
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, SessionStatus.ACTIVE)

        accepted = self.close({"acknowledge_unfinished": True})

        self.assertEqual(accepted.status_code, status.HTTP_200_OK, accepted.json())
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, SessionStatus.CLOSED)
        entry = AuditLog.objects.get(resource_id=self.session.pk, action="close")
        self.assertEqual(
            entry.after["acknowledged_unfinished"], [{"code": "students_not_promoted", "count": 1}]
        )

    def test_a_session_that_is_not_active_is_a_conflict_before_it_is_a_question(self) -> None:
        self.enroll()
        self.close({"acknowledge_unfinished": True})

        self.assertEqual(self.close().status_code, status.HTTP_409_CONFLICT)

    def test_readiness_needs_the_close_key(self) -> None:
        viewer = UserFactory(tenant=self.tenant)
        grant(viewer, "school.academic-session.view")
        authenticate(self.client, viewer)

        response = self.client.get(f"{self.url}/close-readiness")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
