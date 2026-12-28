"""The exam reports in the reporting catalog: the same rows as `/reports/exam-summary`."""

from __future__ import annotations

import datetime
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.exceptions import PermissionDenied
from rest_framework.test import APIClient

from apps.examinations.models import ExamStatus, MarksStatus, QuestionDifficulty, ResultOutcome
from apps.examinations.services import RESULT_VIEW_KEY
from apps.examinations.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ExamFactory,
    ExamSubjectFactory,
    MarksFactory,
    QuestionBankFactory,
    QuestionFactory,
    ResultFactory,
    SectionFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    complete_scale,
    enable_feature,
    grant,
)
from apps.examinations.tests.test_processing import ProcessingTestCase
from apps.examinations.tests.test_reports import SUMMARY
from apps.school_organization.tests.factories import grant_default_role
from core.rbac.models import RecordScope
from core.rbac.permissions import effective_permission_keys
from core.reports import options
from core.reports.access import RUN_KEY, assert_can_run, runnable
from core.reports.registry import registry
from core.reports.tests.parity import CatalogParityTests, ParityCase
from core.tenancy.context import tenant_context

CATALOG_URL = "/api/v1/reports"


class ExamSourceTestCase(ProcessingTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.here = self.campus

    def _query(self, case: ParityCase) -> dict[str, str]:
        chosen = {f"{name}_id": str(value) for name, value in case.filters.items()}
        return {"kind": case.key.removeprefix("exams."), **chosen}

    def source_rows(self, client, case):
        response = client.get(SUMMARY, self._query(case))
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def request_source_export(self, client, case):
        return client.post(SUMMARY, self._query(case), format="json")


class ExamCatalogParityTests(CatalogParityTests, ExamSourceTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.second_paper = self.second_subject()
        with tenant_context(self.tenant.id):
            locked_at = datetime.datetime(2026, 5, 1, 9, tzinfo=datetime.UTC)
            self.exam_subject.marks_locked_at = locked_at
            self.exam_subject.save(update_fields=["marks_locked_at"])
            there = CampusFactory(tenant=self.tenant)
            section_there = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=there
            )
            self.other_exam = ExamFactory(
                tenant=self.tenant, academic_session=self.session, grading_scale=self.scale
            )
            other_paper = ExamSubjectFactory(
                tenant=self.tenant,
                exam=self.other_exam,
                school_class=self.school_class,
                subject=self.subject,
            )
        # Both campuses have a student ranked first; the last names order them.
        student_there = self._enroll(there, section_there, last_name="Adams")
        self._result(student_there, section_there, "A", "91.50", rank=1)
        for rank, (student, grade, score) in enumerate(
            zip(self.students, ("A", "B", "F"), ("88.00", "74.25", "31.00"), strict=True), start=1
        ):
            self._result(student, self.section, grade, score, rank=rank)
        unranked = self._enroll(self.here, self.section)
        self._result(unranked, self.section, None, "0.00", outcome=ResultOutcome.ABSENT)
        self._result(self.students[0], self.section, "C", "65.00", rank=1, exam=self.other_exam)

        with tenant_context(self.tenant.id):
            for student, score in (
                (student_there, "90.00"),
                (self.students[0], "71.00"),
                (self.students[1], "35.00"),
            ):
                for paper in (self.exam_subject, self.second_paper):
                    self.mark(student, exam_subject=paper, theory_marks=Decimal(score))
            self.mark(self.students[2], is_absent=True, status=MarksStatus.DRAFT)
            self.mark(self.students[0], exam_subject=other_paper, theory_marks=Decimal("55.00"))

    def _enroll(self, campus, section, **fields):
        with tenant_context(self.tenant.id):
            student = StudentFactory(tenant=self.tenant, campus=campus, **fields)
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=self.session,
                school_class=self.school_class,
                section=section,
            )
        return student

    def _result(
        self,
        student,
        section,
        grade: str | None,
        score: str,
        *,
        rank: int | None = None,
        exam=None,
        outcome: ResultOutcome | None = None,
    ) -> None:
        by_grade = ResultOutcome.FAIL if grade == "F" else ResultOutcome.PASS
        with tenant_context(self.tenant.id):
            ResultFactory(
                tenant=self.tenant,
                exam=exam or self.exam,
                student=student,
                section=section,
                grade_band=None if grade is None else self.scale.bands.get(label=grade),
                gpa=None if grade is None else Decimal("3.00"),
                total_obtained_marks=Decimal(score),
                percentage=Decimal(score),
                rank_in_section=rank,
                rank_in_class=rank,
                outcome=outcome or by_grade,
            )

    def add_rows(self) -> None:
        student = self._enroll(self.here, self.section)
        self._result(student, self.section, "D", "52.00", rank=9)
        with tenant_context(self.tenant.id):
            for paper in (self.exam_subject, self.second_paper):
                MarksFactory(
                    tenant=self.tenant,
                    exam_subject=paper,
                    student=student,
                    entered_by=self.user.pk,
                    theory_marks=Decimal("52.00"),
                )

    def parity_cases(self) -> list[ParityCase]:
        left_out = {
            "exams.result-register": {"id", "student_id"},
            "exams.pass-fail-analysis": {"section_id"},
            "exams.subject-performance": {"exam_subject_id"},
            "exams.marks-entry-status": {"exam_subject_id"},
            "exams.grade-distribution": {"grade_band_id"},
        }
        return [
            ParityCase(
                key,
                {"exam": self.exam.pk},
                {"exam": self.other_exam.pk},
                frozenset({"kind", *fields}),
            )
            for key, fields in left_out.items()
        ]


class QuestionBankCatalogParityTests(CatalogParityTests, ExamSourceTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.banks = [
                QuestionBankFactory(tenant=self.tenant, subject=self.subject) for _ in range(2)
            ]
            for bank, uses in zip(self.banks, (0, 3), strict=True):
                QuestionFactory(tenant=self.tenant, question_bank=bank, usage_count=uses)

    def add_rows(self) -> None:
        with tenant_context(self.tenant.id):
            for difficulty in QuestionDifficulty.values:
                QuestionFactory(
                    tenant=self.tenant, question_bank=self.banks[0], difficulty=difficulty
                )

    def parity_cases(self) -> list[ParityCase]:
        left_out = frozenset({"kind", "question_bank_id"})
        return [ParityCase("exams.question-bank-usage", left_out=left_out)]

    def test_rows_match_source_endpoint_for_campus_scope(self) -> None:
        """A bank has no campus, so every campus reads the whole school's."""
        (case,) = self.parity_cases()
        campus_reader, client = self._reader(case, here=RESULT_VIEW_KEY)
        everyone, _ = self._reader(case, RESULT_VIEW_KEY)

        rows = self._build(campus_reader, case)

        self.assertEqual(len(rows), 2)
        self.assertEqual(rows, self._source(client, case))
        self.assertEqual(rows, self._build(everyone, case))


class ExamCatalogAccessTests(ProcessingTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.reports")

    def client_for(self, user) -> APIClient:
        client = APIClient()
        authenticate(client, user)
        return client

    def test_a_student_or_guardian_cannot_run_an_exam_report(self) -> None:
        """Both hold `exams.result.view`, and these rows include unpublished results."""
        definition = registry.get("exams.result-register")
        for slug in ("student", "guardian"):
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                role = grant_default_role(user, slug, scope=RecordScope.OWN)
                role.is_restricted_principal = True
                role.save(update_fields=["is_restricted_principal"])
                grant(user, RUN_KEY)

                response = self.client_for(user).post(
                    f"{CATALOG_URL}/exams.result-register:run",
                    {"filters": {"exam": str(self.exam.pk)}},
                    format="json",
                )

                self.assertEqual(response.status_code, 403, response.content)
                with tenant_context(self.tenant.id):
                    # So only the refusal of portal roles stands between them and the rows.
                    self.assertLessEqual(
                        {RUN_KEY, RESULT_VIEW_KEY}, effective_permission_keys(user)
                    )
                    self.assertEqual(runnable(user, self.tenant.pk), [])
                    with self.assertRaises(PermissionDenied):
                        assert_can_run(
                            user=user,
                            tenant_id=self.tenant.pk,
                            definition=definition,
                            mode="view",
                        )

    def test_an_office_role_reads_no_results_and_a_principal_does(self) -> None:
        """Staff see unpublished results, so an accountant's login must not (ADR-0074)."""
        for slug, code in (("accountant", 403), ("principal", 200)):
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, slug)
                client = self.client_for(user)

                run = client.post(
                    f"{CATALOG_URL}/exams.result-register:run",
                    {"filters": {"exam": str(self.exam.pk)}},
                    format="json",
                )
                results = client.get("/api/v1/results", {"exam_id": str(self.exam.pk)})

                self.assertEqual(run.status_code, code, run.content)
                self.assertEqual(results.status_code, code, results.content)

    def test_a_report_about_one_exam_needs_the_exam(self) -> None:
        grant(self.user, RUN_KEY)

        response = self.client.post(
            f"{CATALOG_URL}/exams.result-register:run", {"filters": {}}, format="json"
        )

        self.assertEqual(response.status_code, 422, response.content)
        fields = {detail["field"] for detail in response.json()["error"]["details"]}
        self.assertEqual(fields, {"filters.exam"})

    def test_exam_options_work_without_the_exam_view_key(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, RUN_KEY, RESULT_VIEW_KEY)

        response = self.client_for(reader).get(
            f"{CATALOG_URL}/exams.result-register/filter-options", {"filter": "exam"}
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            response.json()["data"],
            [{"id": str(self.exam.pk), "label": f"{self.exam.name} ({self.session.name})"}],
        )


class ExamOptionTests(ProcessingTestCase):
    def labels(self, user, search: str = "") -> list[str]:
        with tenant_context(self.tenant.id):
            found = options.search(
                "exam", user=user, permission=RESULT_VIEW_KEY, search=search, limit=10
            )
        return [option.label for option in found]

    def test_one_exam_name_is_told_apart_by_its_session(self) -> None:
        with tenant_context(self.tenant.id):
            earlier = AcademicSessionFactory(tenant=self.tenant, name="Old year")
            ExamFactory(
                tenant=self.tenant,
                academic_session=earlier,
                grading_scale=self.scale,
                name=self.exam.name,
            )

        self.assertCountEqual(
            self.labels(self.user),
            [f"{self.exam.name} ({self.session.name})", f"{self.exam.name} (Old year)"],
        )
        self.assertEqual(self.labels(self.user, "old year"), [f"{self.exam.name} (Old year)"])

    def test_a_teacher_picks_only_exams_they_teach_a_paper_in(self) -> None:
        with tenant_context(self.tenant.id):
            ExamFactory(tenant=self.tenant, academic_session=self.session, grading_scale=self.scale)
        grant(self.subject_teacher_user, RESULT_VIEW_KEY, scope=RecordScope.ASSIGNED)

        self.assertEqual(len(self.labels(self.user)), 2)
        self.assertEqual(
            self.labels(self.subject_teacher_user), [f"{self.exam.name} ({self.session.name})"]
        )

    def _earlier_exam(self, session, section, name: str):
        with tenant_context(self.tenant.id):
            exam = ExamFactory(
                tenant=self.tenant, academic_session=session, grading_scale=self.scale, name=name
            )
            ResultFactory(tenant=self.tenant, exam=exam, student=self.students[0], section=section)
        return exam

    def test_a_class_teacher_picks_an_earlier_sessions_exam_with_their_results(self) -> None:
        with tenant_context(self.tenant.id):
            earlier = AcademicSessionFactory(tenant=self.tenant, name="Old year")
        theirs = self._earlier_exam(earlier, self.section, "Finals")
        others = self._earlier_exam(earlier, self.other_section, "Retakes")
        grant(self.teacher_user, RESULT_VIEW_KEY, scope=RecordScope.ASSIGNED)

        # This session's exam has no results yet, and marks entry is still reported on.
        self.assertCountEqual(
            self.labels(self.teacher_user),
            [f"{self.exam.name} ({self.session.name})", "Finals (Old year)"],
        )
        with tenant_context(self.tenant.id):
            found = [
                options.resolve("exam", user=self.teacher_user, permission=RESULT_VIEW_KEY, id=pk)
                for pk in (theirs.pk, others.pk)
            ]
        self.assertEqual([option is None for option in found], [False, True])

    def test_a_class_teachers_exams_take_the_same_queries_however_many(self) -> None:
        grant(self.teacher_user, RESULT_VIEW_KEY, scope=RecordScope.ASSIGNED)
        with tenant_context(self.tenant.id):
            earlier = AcademicSessionFactory(tenant=self.tenant, name="Old year")
        self._earlier_exam(earlier, self.section, "Finals")

        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.labels(self.teacher_user)
            return len(captured)

        queries()  # Fills the permission cache.
        with_two = queries()
        for name in ("Midterm", "Retakes"):
            self._earlier_exam(earlier, self.section, name)

        self.assertEqual(len(self.labels(self.teacher_user)), 4)
        self.assertEqual(queries(), with_two)

    def test_exams_need_the_reports_key_and_stay_in_the_school(self) -> None:
        nobody, other_tenant = UserFactory(tenant=self.tenant), TenantFactory()
        with tenant_context(other_tenant.id):
            theirs = ExamFactory(
                tenant=other_tenant,
                academic_session=AcademicSessionFactory(tenant=other_tenant),
                grading_scale=complete_scale(other_tenant),
                status=ExamStatus.MARKS_ENTRY,
            )

        self.assertEqual(self.labels(nobody), [])
        with tenant_context(self.tenant.id):
            found = [
                options.resolve("exam", user=self.user, permission=RESULT_VIEW_KEY, id=pk)
                for pk in (self.exam.pk, theirs.pk)
            ]
        self.assertEqual([option is None for option in found], [False, True])
