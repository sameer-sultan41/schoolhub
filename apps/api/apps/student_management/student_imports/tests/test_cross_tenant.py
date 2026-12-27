"""Another school's students, guardians, campuses and classes never reach an import."""

from __future__ import annotations

import io

import openpyxl

from apps.school_organization.tests.factories import (
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
)
from apps.student_management.student_imports.tests.base import ROW, URL, StudentImportTestCase
from apps.student_management.tests.factories import GuardianFactory, StudentFactory
from core.tenancy.context import tenant_context


class CrossTenantImportTests(StudentImportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_import()
        other = TenantFactory()
        with tenant_context(other.id):
            campus = CampusFactory(tenant=other, code="MAIN")
            StudentFactory(
                tenant=other,
                campus=campus,
                admission_number="GR-7",
                **{name: ROW[name] for name in ("first_name", "last_name", "date_of_birth")},
            )
            GuardianFactory(
                tenant=other,
                first_name=ROW["guardian_first_name"],
                last_name=ROW["guardian_last_name"],
                phone=ROW["guardian_phone"],
            )
            CampusFactory(tenant=other, code="FOREIGN")
            grade = ClassFactory(tenant=other, name="Foreign grade", code="G1")
            SectionFactory(tenant=other, school_class=grade, campus=campus, name="Foreign section")

    def test_another_schools_student_and_guardian_are_not_known(self) -> None:
        plan = self.plan({"class": "G1", "admission_number": "GR-7"})

        self.assertEqual((plan.issues, plan.skipped, plan.notes), ([], [], []))
        (row,) = plan.ready
        self.assertEqual((row.campus, row.school_class), (self.campus, self.grade))
        self.assertIsNone(row.guardians[0].guardian.guardian_id)

    def test_another_schools_campus_and_section_are_unknown(self) -> None:
        plan = self.plan({"campus_code": "FOREIGN"}, {"section": "Foreign section"})

        self.assert_issues(plan, ("2", "campus_code"), ("3", "section"))

    def test_the_template_never_lists_another_schools_names(self) -> None:
        response = self.client.get(f"{URL}/template")

        workbook = openpyxl.load_workbook(io.BytesIO(response.content))
        text = {
            str(value)
            for sheet in workbook
            for row in sheet.iter_rows(values_only=True)
            for value in row
        }
        self.assertIn("Blue", text)
        self.assertTrue(text.isdisjoint({"FOREIGN", "Foreign grade", "Foreign section"}))
