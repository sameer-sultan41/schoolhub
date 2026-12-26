"""What the import would do with each row, checked against the school's data."""

from __future__ import annotations

import datetime

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.school_organization.tests.factories import (
    CampusFactory,
    ClassFactory,
    SectionFactory,
    grant,
)
from apps.student_management.models import EnrollmentStatus, Student
from apps.student_management.student_imports.columns import IMPORT_PERMISSION
from apps.student_management.student_imports.guardian_matching import SAME_NAME_AND_PHONE
from apps.student_management.student_imports.lookups import load_lookups
from apps.student_management.student_imports.plan import (
    ALREADY_HERE,
    BOTH_GUARDIANS_SAME,
    HERE_ELSEWHERE,
    HERE_WITHOUT_CLASS,
    NUMBER_TAKEN,
    ROLL_NUMBER_TAKEN,
    SAME_NAME_AND_BIRTH,
    SECTION_FULL,
    UNCLEAR_CLASS,
    UNKNOWN_CAMPUS,
    UNKNOWN_SECTION,
    plan_file,
)
from apps.student_management.student_imports.rows import (
    LOST_DIGITS,
    UNKNOWN_HEADING,
    Issue,
    read_file,
)
from apps.student_management.student_imports.tests.base import (
    ROW,
    SECOND_GUARDIAN,
    StudentImportTestCase,
    child,
    csv_file,
)
from apps.student_management.tests.factories import (
    GuardianFactory,
    StudentEnrollmentFactory,
    StudentFactory,
    StudentGuardianFactory,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class PlanTestCase(StudentImportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.grant_import()

    def grant_import(self) -> None:
        self.allow_import()

    def saved_student(self, *, campus=None, **fields) -> Student:
        """The student of `ROW`, already at the school."""
        with tenant_context(self.tenant.id):
            return StudentFactory(
                tenant=self.tenant,
                campus=campus or self.campus,
                **{
                    "first_name": ROW["first_name"],
                    "last_name": ROW["last_name"],
                    "date_of_birth": datetime.date(2015, 6, 1),
                    **fields,
                },
            )

    def enrolled(self, student: Student, **fields) -> None:
        with tenant_context(self.tenant.id):
            StudentEnrollmentFactory(
                tenant=self.tenant,
                student=student,
                academic_session=self.session,
                school_class=self.grade,
                section=self.section,
                **fields,
            )

    def saved_guardian(self, **fields):
        with tenant_context(self.tenant.id):
            return GuardianFactory(
                tenant=self.tenant,
                **{
                    "first_name": ROW["guardian_first_name"],
                    "last_name": ROW["guardian_last_name"],
                    "phone": "+923001234567",
                    **fields,
                },
            )

    def section_at(self, campus, **fields):
        with tenant_context(self.tenant.id):
            return SectionFactory(
                tenant=self.tenant, **{"school_class": self.grade, "campus": campus, **fields}
            )

    def campus_called(self, code: str):
        with tenant_context(self.tenant.id):
            return CampusFactory(tenant=self.tenant, code=code)


class PlacementTests(PlanTestCase):
    def test_a_row_is_placed_in_its_class_and_section(self) -> None:
        plan = self.plan({"class": " g1 ", "section": "BLUE"})

        self.assertEqual(plan.issues, [])
        (ready,) = plan.ready
        self.assertEqual((ready.school_class, ready.section), (self.grade, self.section))
        self.assertEqual(ready.campus, self.campus)

    def test_the_last_seat_goes_to_the_first_row(self) -> None:
        with tenant_context(self.tenant.id):
            self.section.capacity = 1
            self.section.save(update_fields=["capacity"])

        plan = self.plan({}, child("Bilal"))

        self.assertEqual(len(plan.ready), 1)
        self.assert_issues(plan, ("3", "section"))
        self.assertEqual(plan.issues[0].issue, SECTION_FULL)

    def test_a_refused_row_takes_no_seat_or_roll_number(self) -> None:
        with tenant_context(self.tenant.id):
            self.section.capacity = 1
            self.section.save(update_fields=["capacity"])

        plan = self.plan({"gender": "", "roll_number": "1"}, child("Bilal", roll_number="1"))

        self.assert_issues(plan, ("2", "gender"))
        self.assertEqual(len(plan.ready), 1)

    def test_a_section_on_another_campus_is_unknown(self) -> None:
        self.section_at(self.campus_called("NORTH"), name="Green")

        plan = self.plan({"section": "Green"})

        self.assertEqual([issue.issue for issue in plan.issues], [UNKNOWN_SECTION])

    def test_an_inactive_section_is_unknown(self) -> None:
        self.section_at(self.campus, name="Green", is_active=False)

        plan = self.plan({"section": "Green"})

        self.assertEqual([issue.issue for issue in plan.issues], [UNKNOWN_SECTION])

    def test_text_naming_two_classes_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            ClassFactory(tenant=self.tenant, name="G1", code="X1")

        plan = self.plan({"class": "G1"})

        self.assertEqual(
            [(issue.field, issue.issue) for issue in plan.issues], [("class", UNCLEAR_CLASS)]
        )

    def test_a_roll_number_is_used_once_in_a_section(self) -> None:
        self.enrolled(self.saved_student(first_name="Sana"), roll_number="1")

        plan = self.plan(
            {"roll_number": "1"},
            child("Bilal", roll_number="2"),
            child("Hamza", roll_number="2"),
        )

        self.assertEqual(
            [issue.issue for issue in plan.issues],
            [ROLL_NUMBER_TAKEN, "Row 3 has the same roll number in this section."],
        )

    def test_an_ended_enrolments_roll_number_is_taken(self) -> None:
        self.enrolled(
            self.saved_student(first_name="Sana"),
            roll_number="1",
            status=EnrollmentStatus.WITHDRAWN,
        )

        self.assert_issues(self.plan({"roll_number": "1"}), ("2", "roll_number"))

    def test_an_earlier_admission_starts_with_the_session(self) -> None:
        plan = self.plan(
            {"admission_date": "2023-04-05"},
            child("Bilal", admission_date="2026-05-10"),
            child("Hamza", admission_date="2027-04-01"),
        )

        self.assertEqual(
            [row.enrollment_date for row in plan.ready],
            [self.session.start_date, datetime.date(2026, 5, 10)],
        )
        self.assert_issues(plan, ("4", "admission_date"))


class RepeatedStudentTests(PlanTestCase):
    def reasons(self, *rows: dict[str, str]) -> list[str]:
        """Why each row was skipped; every row must be."""
        plan = self.plan(*rows)
        self.assertEqual((plan.ready, plan.issues), ([], []))
        return [skipped.issue for skipped in plan.skipped]

    def test_the_same_file_again_is_all_skipped(self) -> None:
        self.enrolled(self.saved_student())
        self.enrolled(self.saved_student(first_name="Bilal", admission_number="GR-7"))

        self.assertEqual(
            self.reasons({}, child("Bilal", admission_number="gr-7")), [ALREADY_HERE] * 2
        )

    def test_a_skipped_student_without_a_class_is_named(self) -> None:
        self.saved_student()

        self.assertEqual(self.reasons({}), [HERE_WITHOUT_CLASS])

    def test_a_repeat_typed_with_arabic_letters_is_skipped(self) -> None:
        self.enrolled(self.saved_student(first_name="علی"))

        self.assertEqual(self.reasons({"first_name": "علي"}), [ALREADY_HERE])

    def test_a_repeat_is_skipped_although_its_section_is_full(self) -> None:
        self.enrolled(self.saved_student())
        with tenant_context(self.tenant.id):
            self.section.capacity = 1
            self.section.save(update_fields=["capacity"])

        self.assertEqual(self.reasons({}), [ALREADY_HERE])

    def test_a_student_repeated_in_the_file_is_refused_with_the_first_row(self) -> None:
        plan = self.plan(
            {"admission_number": "GR-1"},
            child("Bilal", admission_number="gr-1"),
            {"admission_number": "GR-2"},
        )

        self.assertEqual(len(plan.ready), 1)
        self.assert_issues(plan, ("3", "admission_number"), ("4", "first_name"))
        for issue in plan.issues:
            self.assertIn("Row 2", issue.issue)

    def test_a_number_of_another_student_is_refused(self) -> None:
        self.saved_student(first_name="Sana", admission_number="GR-7")

        plan = self.plan({"admission_number": "gr-7"})

        self.assertEqual([issue.issue for issue in plan.issues], [NUMBER_TAKEN])

    def test_a_deleted_students_number_can_be_typed(self) -> None:
        self.saved_student(admission_number="GR-7", deleted_at=timezone.now())

        self.assertEqual(len(self.plan({"admission_number": "GR-7"}).ready), 1)

    def test_an_unreadable_number_is_refused_not_skipped(self) -> None:
        self.saved_student()

        plan = self.plan({"admission_number": "3.52E+12"})

        self.assertEqual(plan.skipped, [])
        self.assertEqual([issue.issue for issue in plan.issues], [LOST_DIGITS])

    def test_a_misspelled_heading_is_noted(self) -> None:
        with tenant_context(self.tenant.id):
            lookups = load_lookups(actor_id=self.user.pk, session_id=self.session.pk)
            content = csv_file({}).replace(b"guardian_national_id", b"guardian_cnic")
            plan = plan_file(
                read_file(filename="students.csv", data=content),
                lookups=lookups,
                date_format="iso",
            )

        self.assertEqual(plan.notes, [Issue("1", "guardian_cnic", UNKNOWN_HEADING)])
        self.assertEqual(len(plan.ready), 1)

    def test_same_name_and_birth_date_needs_a_reason_and_a_number(self) -> None:
        self.saved_student(admission_number="GR-7")

        refused = self.plan({"admission_number": "GR-8"})
        self.assertEqual([issue.issue for issue in refused.issues], [SAME_NAME_AND_BIRTH])
        self.assert_issues(self.plan({"same_name_reason": "cousins"}), ("2", "same_name_reason"))
        accepted = self.plan({"admission_number": "GR-8", "same_name_reason": "cousins"})
        self.assertEqual(len(accepted.ready), 1)


class GuardianPlanTests(PlanTestCase):
    def test_siblings_share_one_new_guardian(self) -> None:
        plan = self.plan({}, child("Bilal"))

        first, second = (row.guardians[0].guardian for row in plan.ready)
        self.assertIs(first, second)
        self.assertIsNone(first.guardian_id)
        self.assertEqual(
            [(note.row, note.field, note.issue) for note in plan.notes],
            [("3", "guardian_phone", SAME_NAME_AND_PHONE)],
        )

    def test_a_saved_guardian_is_linked(self) -> None:
        saved = self.saved_guardian()

        (row,) = self.plan({}).ready

        self.assertEqual(row.guardians[0].guardian.guardian_id, saved.pk)

    def test_two_parents_with_one_rounded_id_are_not_merged(self) -> None:
        plan = self.plan(
            {
                **SECOND_GUARDIAN,
                "guardian_national_id": "3.52E+12",
                "guardian2_national_id": "3.52E+12",
            }
        )

        self.assertEqual(plan.ready, [])
        self.assert_issues(plan, ("2", "guardian_national_id"), ("2", "guardian2_national_id"))

    def test_one_person_as_both_guardians_is_refused(self) -> None:
        plan = self.plan(
            {
                "guardian2_relationship": "legal_guardian",
                "guardian2_first_name": ROW["guardian_first_name"].upper(),
                "guardian2_last_name": ROW["guardian_last_name"],
                "guardian2_phone": "+92 300 1234567",
            }
        )

        self.assertEqual(
            [(issue.field, issue.issue) for issue in plan.issues],
            [("guardian2_first_name", BOTH_GUARDIANS_SAME)],
        )


class CampusImporterTests(PlanTestCase):
    """Somebody who may import to the MAIN campus only."""

    def grant_import(self) -> None:
        grant(self.user, IMPORT_PERMISSION, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

    def test_an_out_of_reach_campus_reads_as_unknown(self) -> None:
        north = self.campus_called("NORTH")
        self.section_at(north, name="Blue")

        plan = self.plan({"campus_code": "NORTH"}, child("Bilal", campus_code="NOWHERE"))

        self.assertEqual([issue.issue for issue in plan.issues], [UNKNOWN_CAMPUS] * 2)

    def test_a_student_out_of_reach_gets_the_fixed_message(self) -> None:
        """Whatever number is typed, so guessing does not confirm that student's own."""
        self.saved_student(campus=self.campus_called("NORTH"), admission_number="GR-7")

        for number in ("", "GR-7", "GR-8"):
            with self.subTest(number=number):
                plan = self.plan({"admission_number": number})

                self.assertEqual([skipped.issue for skipped in plan.skipped], [HERE_ELSEWHERE])
        for name in (ROW["first_name"], "Bilal"):
            with self.subTest(name=name):
                plan = self.plan(
                    {"first_name": name, "admission_number": "GR-7", "same_name_reason": "cousins"}
                )

                self.assertEqual([issue.issue for issue in plan.issues], [NUMBER_TAKEN])

    def test_a_guardian_out_of_reach_is_not_matched_or_mentioned(self) -> None:
        saved = self.saved_guardian()
        elsewhere = self.saved_student(campus=self.campus_called("NORTH"), first_name="Sana")
        with tenant_context(self.tenant.id):
            StudentGuardianFactory(tenant=self.tenant, student=elsewhere, guardian=saved)

        plan = self.plan({})

        self.assertIsNone(plan.ready[0].guardians[0].guardian.guardian_id)
        self.assertEqual(plan.notes, [])


class PlanQueryTests(PlanTestCase):
    def test_planning_uses_the_same_queries_for_5_and_50_rows(self) -> None:
        with tenant_context(self.tenant.id):
            self.section.capacity = 50
            self.section.save(update_fields=["capacity"])

        def queries(count: int) -> int:
            rows = [
                child(f"Child{n}", guardian_first_name=f"Parent{n}", roll_number=str(n))
                for n in range(count)
            ]
            with CaptureQueriesContext(connection) as captured:
                plan = self.plan(*rows)
            self.assertEqual(len(plan.ready), count)
            return len(captured)

        queries(1)  # Fills the permission cache.
        self.assertEqual(queries(5), queries(50))
