"""Reading one row: what is accepted, and what each refused cell says."""

# cspell:ignore fزارا زارا ٹیسٹ والا

from __future__ import annotations

import datetime
import io
from unittest import mock

import openpyxl
from django.test import SimpleTestCase

from apps.student_management.student_imports import rows
from apps.student_management.student_imports.columns import REQUIRED_COLUMNS
from apps.student_management.student_imports.rows import (
    BAD_ADMISSION_NUMBER,
    BAD_DATE,
    BAD_ID,
    BAD_PHONE,
    DAMAGED_TEXT,
    ENTER_VALUE,
    LOST_DIGITS,
    REASON_NEEDS_NUMBER,
    TWO_PHONES,
    RowReader,
    RowValues,
    read_file,
)
from apps.student_management.student_imports.tests.base import ROW, SECOND_GUARDIAN, csv_file
from core.imports.tabular import ImportFileError


def read(
    cells: dict[str, str] | None = None, *, date_format: str = "iso"
) -> tuple[RowValues, dict[str, str]]:
    """The row's values, and each refused column's issue."""
    (row,) = read_file(filename="students.csv", data=csv_file(cells or {}))
    values, issues = RowReader(date_format=date_format).read(row)
    return values, {issue.field: issue.issue for issue in issues}


class ReadRowTests(SimpleTestCase):
    def test_a_full_row_is_read(self) -> None:
        values, issues = read({"gender": "F", "roll_number": "007", **SECOND_GUARDIAN})

        self.assertEqual(issues, {})
        self.assertEqual(values.row, "2")
        self.assertEqual(values.student["gender"], "female")
        self.assertEqual(values.student["date_of_birth"], datetime.date(2015, 6, 1))
        self.assertEqual(values.roll_number, "007")
        self.assertEqual(
            [(person.first_name, person.relationship) for person in values.guardians],
            [("Omar", "father"), ("Hina", "mother")],
        )
        self.assertIsNone(values.emergency_contact)

    def test_every_bad_column_in_a_row_is_reported(self) -> None:
        _, issues = read(
            {
                "first_name": "",
                "gender": "girl",
                "date_of_birth": "June",
                "guardian_email": "not an email",
            }
        )

        self.assertEqual(list(issues), ["first_name", "date_of_birth", "gender", "guardian_email"])

    def test_every_required_column_must_be_filled(self) -> None:
        _, issues = read({**dict.fromkeys(REQUIRED_COLUMNS, ""), "preferred_name": "Zee"})

        self.assertEqual(issues, dict.fromkeys(REQUIRED_COLUMNS, ENTER_VALUE))

    def test_a_name_longer_than_the_form_allows_is_refused(self) -> None:
        _, issues = read({"first_name": "a" * 101})

        self.assertEqual(list(issues), ["first_name"])

    def test_names_lost_by_excel_are_refused(self) -> None:
        for lost in ("????", "?? ????", "Zar\ufffd", "Za\x00ra"):
            with self.subTest(lost=lost):
                _, issues = read({"first_name": lost})

                self.assertEqual(issues, {"first_name": DAMAGED_TEXT})

    def test_urdu_names_are_kept_exactly(self) -> None:
        values, issues = read({"first_name": "\u200fزارا", "last_name": "ٹیسٹ  والا"})

        self.assertEqual(issues, {})
        self.assertEqual(
            (values.student["first_name"], values.student["last_name"]), ("زارا", "ٹیسٹ والا")
        )

    def test_an_exports_leading_apostrophe_is_removed(self) -> None:
        values, issues = read({"guardian_phone": "'+92 300 1234567"})

        self.assertEqual(issues, {})
        self.assertEqual(values.guardians[0].phone, "+92 300 1234567")

    def test_day_first_dates_only_when_chosen(self) -> None:
        born = {"date_of_birth": "03/04/2015"}

        self.assertEqual(read(born)[1], {"date_of_birth": BAD_DATE["iso"]})
        values, issues = read(born, date_format="dmy")
        self.assertEqual(issues, {})
        self.assertEqual(values.student["date_of_birth"], datetime.date(2015, 4, 3))

    def test_a_day_that_does_not_exist_is_refused(self) -> None:
        _, issues = read({"date_of_birth": "31/02/2015"}, date_format="dmy")

        self.assertEqual(issues, {"date_of_birth": BAD_DATE["dmy"]})

    def test_excel_date_cells_are_read(self) -> None:
        workbook = openpyxl.Workbook()
        workbook.active.append(list(ROW))
        workbook.active.append([*ROW.values()])
        workbook.active["C2"] = datetime.date(2015, 4, 3)
        content = io.BytesIO()
        workbook.save(content)

        (row,) = read_file(filename="students.xlsx", data=content.getvalue())
        for date_format in ("iso", "dmy"):
            with self.subTest(date_format=date_format):
                values, issues = RowReader(date_format=date_format).read(row)

                self.assertEqual(issues, [])
                self.assertEqual(values.student["date_of_birth"], datetime.date(2015, 4, 3))

    def test_admission_before_birth_is_refused(self) -> None:
        _, issues = read({"admission_date": "2015-05-31"})

        self.assertEqual(list(issues), ["admission_date"])

    def test_half_a_second_guardian_is_refused(self) -> None:
        _, issues = read({"guardian2_first_name": "Hina"})

        self.assertEqual(
            list(issues), ["guardian2_relationship", "guardian2_last_name", "guardian2_phone"]
        )

    def test_half_an_emergency_contact_is_refused(self) -> None:
        _, issues = read({"emergency_contact_name": "Aunt Test"})

        self.assertEqual(
            list(issues), ["emergency_contact_relationship", "emergency_contact_phone"]
        )

    def test_a_phone_needs_digits_and_no_letters(self) -> None:
        for phone in ("12345", "0300 CALL ME 1", "n/a"):
            with self.subTest(phone=phone):
                self.assertEqual(read({"guardian_phone": phone})[1], {"guardian_phone": BAD_PHONE})

    def test_two_phones_in_one_cell_are_refused(self) -> None:
        _, issues = read({"guardian_phone": "0300 1234567 / 0311 7654321"})

        self.assertEqual(issues, {"guardian_phone": TWO_PHONES})

    def test_a_filler_is_not_a_national_id(self) -> None:
        for filler in ("N/A", "nil", "0", "-", "1234", "00000-0000000-0"):
            with self.subTest(filler=filler):
                self.assertEqual(
                    read({"guardian_national_id": filler})[1], {"guardian_national_id": BAD_ID}
                )

    def test_a_filler_is_not_an_admission_number(self) -> None:
        for filler in ("N/A", "nil", "0", "-", "000"):
            with self.subTest(filler=filler):
                self.assertEqual(
                    read({"admission_number": filler})[1],
                    {"admission_number": BAD_ADMISSION_NUMBER},
                )
        for number in ("7", "GR-7", "\u06f7"):
            with self.subTest(number=number):
                self.assertEqual(read({"admission_number": number})[1], {})

    def test_a_phone_id_or_number_in_scientific_notation_is_refused(self) -> None:
        for column in ("guardian_phone", "guardian_national_id", "admission_number"):
            with self.subTest(column=column):
                self.assertEqual(read({column: "3.52E+12"})[1], {column: LOST_DIGITS})

    def test_a_long_number_excel_gave_a_decimal_is_whole(self) -> None:
        values, issues = read({"guardian_national_id": "3520212345671.0"})

        self.assertEqual(issues, {})
        self.assertEqual(values.guardians[0].national_id, "3520212345671")

    def test_a_reason_needs_an_admission_number(self) -> None:
        self.assertEqual(
            read({"same_name_reason": "twins"})[1], {"same_name_reason": REASON_NEEDS_NUMBER}
        )
        self.assertEqual(read({"same_name_reason": "twins", "admission_number": "GR-7"})[1], {})

    def test_an_issue_never_repeats_the_cell(self) -> None:
        # Digits, so the shifted text is refused as a phone, a date and an email too.
        typed = "Shifted 99"
        _, issues = read({**dict.fromkeys(ROW, typed), "guardian_email": typed})

        self.assertIn("gender", issues)
        self.assertIn("guardian_relationship", issues)
        self.assertIn("guardian_email", issues)
        for column, issue in issues.items():
            with self.subTest(column=column):
                self.assertNotIn(typed.lower(), issue.lower())


class ReadFileTests(SimpleTestCase):
    def test_rows_of_only_commas_are_not_students(self) -> None:
        content = csv_file({}) + b",,,,\n , ,\n"

        # Nor do they count towards the limit.
        with mock.patch.object(rows, "MAX_IMPORT_ROWS", 1):
            self.assertEqual(len(read_file(filename="students.csv", data=content)), 1)

    def test_the_older_file_is_refused_with_the_missing_columns(self) -> None:
        with self.assertRaisesMessage(ImportFileError, "guardian_phone"):
            read_file(filename="students.csv", data=b"first_name,last_name\nZara,Khan\n")
