"""What `:execute` asks about before it ends this year's enrollments (ADR-0064)."""

from __future__ import annotations

import datetime

from rest_framework import status

from apps.academics.models import PromotionDecision, StudentPromotion
from apps.academics.promotions import services
from apps.academics.promotions.tests.test_promotion import (
    EXECUTE,
    PREPARE_KEYS,
    PromotionTestCase,
)
from apps.academics.tests.factories import (
    ClassFactory,
    authenticate,
    enable_feature,
)
from apps.examinations.models import Exam, ExamStatus
from apps.examinations.tests.factories import (
    ExamFactory,
    ExamSubjectFactory,
    complete_scale,
    disable_feature,
)
from apps.school_organization.models import Class
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from core.audit.models import AuditLog
from core.jobs.models import BackgroundJob
from core.jobs.tests.base import run_on_commit
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

ACKNOWLEDGED = {"acknowledge_unfinished": True}


class ExecuteReadinessTests(PromotionTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.examinations")
        with tenant_context(self.tenant.id):
            self.scale = complete_scale(self.tenant)

    def on_day(self, day: datetime.date):
        """02:00 at the school: the UTC date is still the day before."""
        return school_clock(self.tenant, datetime.datetime.combine(day, datetime.time(2)))

    def make_exam(self, school_class: Class, **fields) -> Exam:
        with tenant_context(self.tenant.id):
            exam = ExamFactory(
                tenant=self.tenant,
                academic_session=self.session,
                grading_scale=self.scale,
                **fields,
            )
            ExamSubjectFactory(
                tenant=self.tenant, exam=exam, school_class=school_class, subject=self.subject
            )
        return exam

    def execute(self, batch_id: str, body: dict | None = None, **extra):
        return run_on_commit(
            self,
            lambda: self.client.post(
                f"/api/v1/student-promotions/{batch_id}:execute", body or {}, format="json", **extra
            ),
        )

    def readiness(self, batch_id: str) -> list[dict]:
        response = self.client.get(f"/api/v1/student-promotions/{batch_id}/execute-readiness")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return response.json()["data"]["unfinished"]

    def assert_not_executed(self) -> None:
        with tenant_context(self.tenant.id):
            self.assertFalse(BackgroundJob.objects.exists())
            enrollment = StudentEnrollment.objects.get(pk=self.enrollment.pk)
        self.assertEqual(enrollment.status, EnrollmentStatus.ACTIVE)

    def test_the_last_school_day_is_asked_about_and_the_next_is_not(self) -> None:
        batch_id = self._approved_batch()

        with self.on_day(self.session.end_date):
            refused = self.execute(batch_id)
            unfinished = self.readiness(batch_id)

        self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY, refused.json())
        self.assertEqual(refused.json()["error"]["details"][0]["field"], "acknowledge_unfinished")
        self.assertEqual(refused.json()["error"]["meta"]["unfinished"], unfinished)
        self.assertEqual(
            unfinished,
            [
                {
                    "code": "session_not_ended",
                    "count": 1,
                    "names": [self.session.name],
                    "ends_on": "2026-03-31",
                }
            ],
        )
        self.assert_not_executed()

        with self.on_day(self.session.end_date + datetime.timedelta(days=1)):
            self.assertEqual(self.readiness(batch_id), [])
            self.assertEqual(self.execute(batch_id).status_code, status.HTTP_202_ACCEPTED)

    def test_unpublished_results_of_the_class_are_asked_about(self) -> None:
        batch_id = self._approved_batch()
        exam = self.make_exam(self.school_class, name="Annual", status=ExamStatus.MARKS_ENTRY)

        response = self.execute(batch_id)

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(
            self.readiness(batch_id),
            [{"code": "unpublished_results", "count": 1, "names": ["Annual"], "ends_on": None}],
        )
        self.assert_not_executed()

        with tenant_context(self.tenant.id):
            Exam.objects.filter(pk=exam.pk).update(status=ExamStatus.PUBLISHED)
        self.assertEqual(self.execute(batch_id).status_code, status.HTTP_202_ACCEPTED)

    def test_an_exam_of_another_class_is_not_listed(self) -> None:
        batch_id = self._approved_batch()
        self.make_exam(self.next_class, status=ExamStatus.MARKS_ENTRY)

        self.assertEqual(self.readiness(batch_id), [])

    def test_exams_are_not_read_while_their_module_is_off(self) -> None:
        batch_id = self._approved_batch()
        self.make_exam(self.school_class, status=ExamStatus.MARKS_ENTRY)
        disable_feature(self.tenant, "module.examinations")

        self.assertEqual(self.readiness(batch_id), [])

    def test_an_acknowledgement_executes_and_is_audited(self) -> None:
        batch_id = self._approved_batch()
        self.make_exam(self.school_class, status=ExamStatus.MARKS_ENTRY)

        response = self.execute(batch_id, ACKNOWLEDGED)

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED, response.json())
        entry = AuditLog.objects.get(
            tenant_id=self.tenant.pk,
            action="execute",
            resource_id=response.json()["data"]["job_id"],
        )
        self.assertEqual(
            entry.after["acknowledged_unfinished"],
            [{"code": "unpublished_results", "count": 1}],
        )

    def test_a_retry_without_the_flag_replays_the_acknowledged_run(self) -> None:
        """The batch is executed by then, so the client has nothing left to acknowledge."""
        batch_id = self._approved_batch()
        self.make_exam(self.school_class, status=ExamStatus.MARKS_ENTRY)
        first = self.execute(batch_id, ACKNOWLEDGED, HTTP_IDEMPOTENCY_KEY="one-intent")

        retry = self.execute(batch_id, HTTP_IDEMPOTENCY_KEY="one-intent")

        self.assertEqual(retry.status_code, status.HTTP_202_ACCEPTED, retry.json())
        self.assertEqual(retry.json()["data"]["job_id"], first.json()["data"]["job_id"])

    def test_the_flag_must_be_a_boolean(self) -> None:
        batch_id = self._approved_batch()

        response = self.execute(batch_id, {"acknowledge_unfinished": "maybe"})

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_readiness_needs_the_execute_key(self) -> None:
        batch_id = self._approved_batch()
        authenticate(self.client, self.second_user("academics.promotion.approve"))
        url = f"/api/v1/student-promotions/{batch_id}/execute-readiness"

        self.assertEqual(self.client.get(url).status_code, status.HTTP_403_FORBIDDEN)

        authenticate(self.client, self.second_user(EXECUTE))
        self.assertEqual(self.client.get(url).status_code, status.HTTP_200_OK)


class UndecidedProposalTests(PromotionTestCase):
    """A switched-off or missing next class is a question, never a skip or a graduation."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARE_KEYS)

    def switch_off(self, school_class: Class) -> None:
        with tenant_context(self.tenant.id):
            Class.objects.filter(pk=school_class.pk).update(is_active=False)

    def row(self, batch_id: str) -> StudentPromotion:
        with tenant_context(self.tenant.id):
            return StudentPromotion.objects.alive().get(batch_id=batch_id)

    def assert_undecided(self, row: StudentPromotion, reason: str) -> None:
        self.assertEqual(row.decision, PromotionDecision.UNDECIDED)
        self.assertIsNone(row.to_class_id)
        self.assertEqual(row.decision_basis["undecided_reason"], reason)
        self.assertEqual(row.decision_basis["next_level"], 7)

    def test_an_inactive_next_class_is_not_stepped_over(self) -> None:
        with tenant_context(self.tenant.id):
            ClassFactory(tenant=self.tenant, level=8)
        self.switch_off(self.next_class)

        row = self.row(self.create_batch())

        self.assert_undecided(row, "next_class_inactive")
        self.assertEqual(row.decision_basis["next_class_name"], self.next_class.name)

    def test_an_inactive_top_class_does_not_graduate_the_one_below(self) -> None:
        self.switch_off(self.next_class)

        self.assert_undecided(self.row(self.create_batch()), "next_class_inactive")

    def test_a_missing_next_level_is_not_stepped_over(self) -> None:
        with tenant_context(self.tenant.id):
            Class.objects.filter(pk=self.next_class.pk).update(level=8)

        row = self.row(self.create_batch())

        self.assert_undecided(row, "next_level_missing")
        self.assertIsNone(row.decision_basis["next_class_name"])

    def test_submit_waits_for_every_decision_then_for_its_reason(self) -> None:
        self.switch_off(self.next_class)
        batch_id = self.create_batch()

        refused = self.transition(batch_id, "submit")
        self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(refused.json()["error"]["details"][0]["field"], "decision")

        self.edit_decision(batch_id, {"decision": PromotionDecision.GRADUATED})
        unexplained = self.transition(batch_id, "submit")
        self.assertEqual(unexplained.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(unexplained.json()["error"]["details"][0]["field"], "override_reason")

        self.edit_decision(batch_id, {"override_reason": "The school no longer runs this grade."})
        self.assertEqual(self.transition(batch_id, "submit").status_code, status.HTTP_200_OK)

    def test_an_undecided_row_takes_remarks_but_not_a_class_on_its_own(self) -> None:
        self.switch_off(self.next_class)
        batch_id = self.create_batch()

        self.edit_decision(batch_id, {"remarks": "Asked the principal."})
        response = self.patch_decision(batch_id, {"to_class_id": str(self.school_class.pk)})

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.json()["error"]["details"][0]["field"], "decision")

    def test_a_decided_row_cannot_be_made_undecided(self) -> None:
        batch_id = self.create_batch()

        response = self.patch_decision(
            batch_id, {"decision": PromotionDecision.UNDECIDED, "to_class_id": None}
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.row(batch_id).decision, PromotionDecision.PROMOTED)

    def test_an_undecided_row_that_skipped_the_api_is_not_executed(self) -> None:
        batch_id = self._approved_batch()
        with tenant_context(self.tenant.id):
            StudentPromotion.objects.alive().filter(batch_id=batch_id).update(
                decision=PromotionDecision.UNDECIDED, to_class=None
            )

        report = services.execute_batch(
            batch_id=batch_id, tenant_id=self.tenant.id, actor_id=self.user.pk
        )

        self.assertEqual(report["failed"][0]["error"], "Choose a decision for this student.")
        with tenant_context(self.tenant.id):
            enrollment = StudentEnrollment.objects.get(pk=self.enrollment.pk)
        self.assertEqual(enrollment.status, EnrollmentStatus.ACTIVE)
