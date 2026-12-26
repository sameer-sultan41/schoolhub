"""`/exam-report-exports/{job_id}:download` and `/question-papers/{job_id}:download` (§16)."""

from __future__ import annotations

from django.utils import timezone

from apps.academics.models import TeacherSubjectAllocation
from apps.examinations.tests.base import ExaminationsAPITestCase
from apps.examinations.tests.factories import authenticate, grant
from apps.examinations.tests.test_question_banks import QuestionBankTestCase
from core.jobs.tests.downloads import JobFileDownloadTests, ReportFileDownloadTests
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class ExamReportDownloadTests(ReportFileDownloadTests, ExaminationsAPITestCase):
    path = "exam-report-exports"
    job_type = "exams.report-export"
    purpose = "exams.result-export"
    keys = ("exams.result.view",)
    export_key = "exams.result.export"
    features = ("module.examinations",)


class QuestionPaperDownloadTests(JobFileDownloadTests, QuestionBankTestCase):
    path = "question-papers"
    job_type = "exams.assemble-paper"
    purpose = "exams.exam-paper"
    keys = ("exams.question-bank.view", "exams.question-bank.update")
    features = ("module.examinations",)

    def job_payload(self) -> dict:
        return {"question_bank_id": str(self.bank.pk)}

    def test_reading_banks_is_not_enough(self) -> None:
        user = self.sign_in_with("exams.question-bank.view")

        self.assertEqual(self.download(self.finished_job(created_by=user.pk)).status_code, 403)

    def test_a_teacher_moved_off_the_subject_loses_the_paper(self) -> None:
        grant(self.subject_teacher_user, *self.keys, scope=RecordScope.ASSIGNED)
        authenticate(self.client, self.subject_teacher_user)
        job = self.finished_job(created_by=self.subject_teacher_user.pk)
        self.assertEqual(self.download(job).status_code, 200)

        with tenant_context(self.tenant.id):
            TeacherSubjectAllocation.objects.filter(staff=self.subject_teacher).update(
                effective_to=timezone.localdate()
            )

        self.assertEqual(self.download(job).status_code, 404)

    def test_the_bank_view_scope_still_applies(self) -> None:
        """An `all` update role does not reach a bank the caller's view role hides."""
        user = self.sign_in_with("exams.question-bank.view", scope=RecordScope.ASSIGNED)
        grant(user, "exams.question-bank.update", scope=RecordScope.ALL)

        self.assertEqual(self.download(self.finished_job(created_by=user.pk)).status_code, 404)
