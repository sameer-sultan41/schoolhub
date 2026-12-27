"""core.imports.tabular — the one bulk-import file parser every importer shares."""

from __future__ import annotations

import csv
import datetime
import io
import zipfile

import openpyxl
from django.test import SimpleTestCase
from openpyxl.chart import BarChart, Reference

from core.imports.tabular import (
    ROW_NUMBER_KEY,
    ImportFileError,
    _cell_text,
    _xlsx_row,
    count_rows,
    parse_rows,
)


def _xlsx(rows: list[list[object]]) -> bytes:
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _docx() -> bytes:
    """The parts of a Word document that say what it is."""
    word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
    content_types = (
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="xml" ContentType="application/xml"/>'
        f'<Override PartName="/word/document.xml" ContentType="{word}"/>'
        "</Types>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("word/document.xml", "<document/>")
    return buffer.getvalue()


def _cut_short(data: bytes, part: str, *, at: bytes) -> bytes:
    """The workbook with `part` ending where `at` begins."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as source, zipfile.ZipFile(buffer, "w") as target:
        for name in source.namelist():
            content = source.read(name)
            target.writestr(name, content[: content.index(at)] if name == part else content)
    return buffer.getvalue()


class ParseCsvTests(SimpleTestCase):
    def test_strips_a_utf8_bom_from_the_first_header(self) -> None:
        bom = chr(0xFEFF)
        rows = parse_rows(filename="s.csv", data=(bom + "first_name\nAmina\n").encode())
        self.assertEqual(rows[0]["first_name"], "Amina")

    def test_csv_row_numbers_survive_a_blank_line(self) -> None:
        rows = parse_rows(filename="s.csv", data=b"first_name\nAmina\n\nBilal\n")
        self.assertEqual([r[ROW_NUMBER_KEY] for r in rows], ["2", "4"])

    def test_csv_rows_of_only_commas_are_dropped_and_not_counted(self) -> None:
        data = b"first_name,last_name\nAmina,Khan\n,\n , \nBilal,Khan\n"
        rows = parse_rows(filename="s.csv", data=data, max_rows=2)
        self.assertEqual([r[ROW_NUMBER_KEY] for r in rows], ["2", "5"])

    def test_non_utf8_csv_raises_a_readable_error(self) -> None:
        with self.assertRaisesMessage(ImportFileError, "CSV UTF-8"):
            parse_rows(filename="s.csv", data="first_name\nZoë\n".encode("cp1252"))

    def test_every_line_ending_is_read_alike(self) -> None:
        for ending in ("\n", "\r\n", "\r"):
            with self.subTest(ending=ending):
                text = ending.join(["first_name,last_name", "Amina,Khan", "Bilal,Raza", ""])
                rows = parse_rows(filename="s.csv", data=text.encode())
                self.assertEqual(
                    [(r["first_name"], r["last_name"], r[ROW_NUMBER_KEY]) for r in rows],
                    [("Amina", "Khan", "2"), ("Bilal", "Raza", "3")],
                )

    def test_a_cell_too_long_for_csv_raises_a_readable_error(self) -> None:
        long_cell = "x" * (csv.field_size_limit() + 1)
        for text in (f"first_name\n{long_cell}\n", f"{long_cell}\nAmina\n"):
            with (
                self.subTest(start=text[:12]),
                self.assertRaisesMessage(ImportFileError, "could not be read as CSV"),
            ):
                parse_rows(filename="s.csv", data=text.encode())

    def test_header_names_are_whitespace_stripped(self) -> None:
        rows = parse_rows(filename="s.csv", data=b" first_name ,last_name\nAmina,Khan\n")
        self.assertEqual(rows[0]["first_name"], "Amina")

    def test_a_missing_required_header_fails_before_any_row(self) -> None:
        with self.assertRaisesMessage(ImportFileError, "first_name"):
            parse_rows(
                filename="s.csv",
                data=b"First Name,last_name\nAmina,Khan\n",
                required_columns=("first_name", "last_name"),
            )

    def test_an_empty_file_with_required_columns_is_a_readable_error(self) -> None:
        with self.assertRaisesMessage(ImportFileError, "header"):
            parse_rows(filename="s.csv", data=b"", required_columns=("first_name",))


class ParseXlsxTests(SimpleTestCase):
    def test_xlsx_date_cells_become_iso_dates(self) -> None:
        data = _xlsx([["first_name", "date_of_birth"], ["Amina", datetime.date(2015, 6, 1)]])
        rows = parse_rows(filename="s.xlsx", data=data)
        self.assertEqual(rows[0]["date_of_birth"], "2015-06-01")

    def test_xlsx_row_numbers_skip_blank_rows_without_drifting(self) -> None:
        data = _xlsx([["first_name"], ["Amina"], [None], ["Bilal"]])
        rows = parse_rows(filename="S.XLSX", data=data)
        self.assertEqual([r[ROW_NUMBER_KEY] for r in rows], ["2", "4"])

    def test_an_empty_workbook_has_no_rows(self) -> None:
        self.assertEqual(parse_rows(filename="s.xlsx", data=_xlsx([])), [])

    def test_a_short_row_is_padded_like_csv_restval(self) -> None:
        row = _xlsx_row(["first_name", "last_name"], ("Amina",), sheet_row=3)
        self.assertEqual(row, {"first_name": "Amina", "last_name": "", ROW_NUMBER_KEY: "3"})

    def test_a_missing_required_header_in_xlsx_is_a_readable_error(self) -> None:
        data = _xlsx([["first_name"], ["Amina"]])
        with self.assertRaisesMessage(ImportFileError, "last_name"):
            parse_rows(filename="s.xlsx", data=data, required_columns=("first_name", "last_name"))

    def test_a_corrupt_workbook_raises_a_readable_error(self) -> None:
        with self.assertRaisesMessage(ImportFileError, ".xlsx"):
            parse_rows(filename="s.xlsx", data=b"not a zip")

    def test_a_word_document_renamed_to_xlsx_raises_a_readable_error(self) -> None:
        with self.assertRaisesMessage(ImportFileError, "not a readable .xlsx workbook"):
            parse_rows(filename="s.xlsx", data=_docx())
        # The upload's quota check reads the file before any job can report on it.
        self.assertEqual(count_rows(filename="s.xlsx", data=_docx()), 0)

    def test_a_workbook_with_broken_xml_raises_a_readable_error(self) -> None:
        data = _xlsx([["first_name"], ["Amina"]])
        for part, at in (
            ("xl/workbook.xml", b"</workbook>"),
            # Found only while the rows are read.
            ("xl/worksheets/sheet1.xml", b"</sheetData>"),
        ):
            with (
                self.subTest(part=part),
                self.assertRaisesMessage(ImportFileError, "not a readable .xlsx workbook"),
            ):
                parse_rows(filename="s.xlsx", data=_cut_short(data, part, at=at))

    def test_reads_the_named_sheet_not_the_open_one(self) -> None:
        workbook = openpyxl.Workbook()
        workbook.active.title = "Students"
        workbook.active.append(["first_name"])
        workbook.active.append(["Amina"])
        lists = workbook.create_sheet("Lists")
        lists.append(["campus"])
        workbook.active = lists
        buffer = io.BytesIO()
        workbook.save(buffer)

        rows = parse_rows(filename="s.xlsx", data=buffer.getvalue(), sheet_name="Students")

        self.assertEqual([row["first_name"] for row in rows], ["Amina"])

    def test_reading_stops_just_past_the_row_limit(self) -> None:
        # The last cell is over the reader's limit, so reaching it gives another error.
        text = b"name\nA\nB\nC\n" + b"x" * (csv.field_size_limit() + 1)
        workbook = _xlsx([["name"], ["A"], ["B"], ["C"]])
        for filename, data in (("f.csv", text), ("f.xlsx", workbook)):
            with (
                self.subTest(filename),
                self.assertRaisesMessage(ImportFileError, "at most 2 rows"),
            ):
                parse_rows(filename=filename, data=data, max_rows=2)
        self.assertEqual(len(parse_rows(filename="f.xlsx", data=workbook, max_rows=3)), 3)

    def test_falls_back_to_the_open_sheet(self) -> None:
        data = _xlsx([["first_name"], ["Amina"]])

        rows = parse_rows(filename="s.xlsx", data=data, sheet_name="Students")

        self.assertEqual([row["first_name"] for row in rows], ["Amina"])

    def test_a_workbook_saved_on_a_chart_raises_a_readable_error(self) -> None:
        workbook = openpyxl.Workbook()
        workbook.active.append([1])
        chart = BarChart()
        chart.add_data(Reference(workbook.active, min_col=1, min_row=1))
        chartsheet = workbook.create_chartsheet()
        chartsheet.add_chart(chart)
        workbook.active = chartsheet
        buffer = io.BytesIO()
        workbook.save(buffer)

        with self.assertRaisesMessage(ImportFileError, "not a readable .xlsx workbook"):
            parse_rows(filename="s.xlsx", data=buffer.getvalue())


class CellTextTests(SimpleTestCase):
    def test_a_midnight_datetime_is_a_plain_date(self) -> None:
        self.assertEqual(_cell_text(datetime.datetime(2026, 4, 1, 0, 0)), "2026-04-01")

    def test_a_datetime_with_a_time_of_day_drops_the_time(self) -> None:
        # Never an "...T08:30:00" string: date columns are read with date.fromisoformat.
        self.assertEqual(_cell_text(datetime.datetime(2026, 4, 1, 8, 30)), "2026-04-01")

    def test_a_time_cell_stays_a_clock_time(self) -> None:
        self.assertEqual(_cell_text(datetime.time(8, 30)), "08:30:00")

    def test_a_datetime_on_excels_epoch_is_a_time_only_cell(self) -> None:
        self.assertEqual(_cell_text(datetime.datetime(1899, 12, 30, 8, 30)), "08:30:00")

    def test_a_blank_cell_is_empty_text(self) -> None:
        self.assertEqual(_cell_text(None), "")

    def test_an_xlsx_time_cell_round_trips_through_the_parser(self) -> None:
        data = _xlsx([["check_in"], [datetime.time(8, 30)]])
        self.assertEqual(parse_rows(filename="s.xlsx", data=data)[0]["check_in"], "08:30:00")
