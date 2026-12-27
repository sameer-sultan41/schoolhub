"""The template a clerk downloads, and that a filled one imports."""

# cspell:ignore زارا

from __future__ import annotations

import datetime
import io

import openpyxl

from apps.school_organization.tests.factories import CampusFactory, SectionFactory, grant
from apps.student_management.student_imports.columns import (
    COLUMNS,
    IMPORT_PERMISSION,
    SHEET_NAME,
)
from apps.student_management.student_imports.template import (
    DATE_FORMAT,
    HELP_SHEET,
    LISTS_SHEET,
    TEXT_FORMAT,
)
from apps.student_management.student_imports.tests.base import ROW, URL, StudentImportTestCase
from core.jobs.models import JobStatus
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class StudentImportTemplateTests(StudentImportTestCase):
    def download(self) -> openpyxl.Workbook:
        response = self.client.get(f"{URL}/template")
        self.assertEqual(response.status_code, 200)
        self.assertIn("attachment", response["Content-Disposition"])
        return openpyxl.load_workbook(io.BytesIO(response.content))

    def listed(self, workbook: openpyxl.Workbook) -> set[object]:
        rows = workbook[LISTS_SHEET].iter_rows(values_only=True)
        return {value for row in rows for value in row if value is not None}

    def test_the_students_sheet_has_only_headings(self) -> None:
        self.allow_import()

        workbook = self.download()

        self.assertEqual(workbook.sheetnames, [SHEET_NAME, LISTS_SHEET, HELP_SHEET])
        rows = list(workbook[SHEET_NAME].iter_rows(values_only=True))
        self.assertEqual(rows, [tuple(column.name for column in COLUMNS)])

    def test_numbers_are_kept_as_text_and_dates_as_dates(self) -> None:
        self.allow_import()

        sheet = self.download()[SHEET_NAME]

        formats = {
            cell.value: sheet.column_dimensions[cell.column_letter].number_format
            for cell in sheet[1]
        }
        for column in ("guardian_phone", "guardian_national_id", "admission_number", "roll_number"):
            self.assertEqual(formats[column], TEXT_FORMAT, column)
        self.assertEqual(formats["date_of_birth"], DATE_FORMAT)

    def test_the_filled_template_imports_cleanly(self) -> None:
        self.allow_import()
        workbook = self.download()
        dates = ("date_of_birth", "admission_date")
        filled = {
            **ROW,
            **{column: datetime.date.fromisoformat(ROW[column]) for column in dates},
            "first_name": "زارا",
        }
        workbook[SHEET_NAME].append([filled.get(column.name) for column in COLUMNS])
        # Saved while another sheet is open.
        workbook.active = workbook.sheetnames.index(LISTS_SHEET)
        content = io.BytesIO()
        workbook.save(content)

        job = self.job(content.getvalue(), name="students.xlsx")

        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        self.assertEqual((job.result["succeeded"], job.result["errors"]), (1, []))

    def test_the_template_lists_only_reachable_campuses(self) -> None:
        with tenant_context(self.tenant.id):
            north = CampusFactory(tenant=self.tenant, code="NORTH")
            SectionFactory(tenant=self.tenant, school_class=self.grade, campus=north, name="Hidden")
        grant(self.user, IMPORT_PERMISSION, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        listed = self.listed(self.download())

        self.assertLessEqual({"MAIN", "Blue"}, listed)
        self.assertTrue(listed.isdisjoint({"NORTH", "Hidden"}))

    def test_the_template_escapes_a_formula_name(self) -> None:
        self.allow_import()
        with tenant_context(self.tenant.id):
            SectionFactory(
                tenant=self.tenant, school_class=self.grade, campus=self.campus, name="=1+1"
            )

        listed = self.listed(self.download())

        self.assertIn("'=1+1", listed)
        self.assertNotIn("=1+1", listed)

    def test_the_template_needs_the_import_permission(self) -> None:
        self.assertEqual(self.client.get(f"{URL}/template").status_code, 403)
