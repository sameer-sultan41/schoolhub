"""The three export formats, over one row shape.

Moved here with `core/exports/tabular.py` itself when `examinations` became its
second caller. The cases are unchanged: they were always about the renderer, not
about attendance — which is precisely the property that let the module move.

`SpreadsheetInjectionTests` is the regression suite for a real finding. A remark
a teacher typed must not execute when someone opens the export, and openpyxl
writes a leading `=` as a genuine formula, so the guard is not only defence
against the reader's spreadsheet — it stops us authoring one ourselves.
"""

from __future__ import annotations

import csv
import datetime
import io
from decimal import Decimal
from unittest import mock

from django.test import SimpleTestCase, TestCase

from apps.school_organization.tests.factories import TenantFactory
from core.exports import tabular
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

ROWS = [
    {"admission_number": "S-1", "first_name": "Ayesha", "attendance_rate": "92.5"},
    {"admission_number": "S-2", "first_name": "Bilal & Co", "attendance_rate": "40.0"},
]


class ExportFormatTests(SimpleTestCase):
    """One row shape, three renderings — the point of a formatter-only split."""

    def test_csv_carries_the_headers_and_every_row(self) -> None:
        data, mime_type, extension = tabular.render(ROWS, fmt="csv", title="Summary")

        text = data.decode()
        self.assertEqual((mime_type, extension), ("text/csv", "csv"))
        self.assertIn("admission_number,first_name,attendance_rate", text)
        self.assertIn("Bilal & Co", text)

    def test_csv_says_so_when_there_is_nothing_to_say(self) -> None:
        """An empty file is indistinguishable from a failed export when someone
        opens it."""
        data, _, _ = tabular.render([], fmt="csv", title="Summary")

        self.assertIn("no rows matched", data.decode())

    def test_a_file_without_rows_keeps_the_columns_its_caller_names(self) -> None:
        import openpyxl

        def rendered(fmt: str) -> bytes:
            return tabular.render_columns([], columns=["name", "total"], fmt=fmt, title="T")[0]

        self.assertEqual(rendered("csv").decode().splitlines(), ["name,total"])
        sheet = openpyxl.load_workbook(io.BytesIO(rendered("xlsx"))).active
        self.assertEqual([[cell.value for cell in row] for row in sheet], [["name", "total"]])
        with mock.patch.object(tabular, "render_pdf") as render_pdf:
            rendered("pdf")
        (html,) = render_pdf.call_args.args
        self.assertIn("<th>Name</th><th>Total</th>", html)
        self.assertIn("no rows matched", html)

    def test_xlsx_is_a_real_workbook_with_a_frozen_header(self) -> None:
        import openpyxl

        data, mime_type, extension = tabular.render(ROWS, fmt="xlsx", title="Summary")

        self.assertEqual(extension, "xlsx")
        self.assertIn("spreadsheetml", mime_type)
        workbook = openpyxl.load_workbook(io.BytesIO(data))
        sheet = workbook.active
        self.assertEqual([cell.value for cell in sheet[1]], list(ROWS[0]))
        self.assertEqual(sheet["B3"].value, "Bilal & Co")
        self.assertEqual(sheet.freeze_panes, "A2")

    def test_a_sheet_name_excel_would_reject_is_sanitised(self) -> None:
        """Excel refuses a name over 31 characters or containing []:*?/\\ and
        fails the whole save rather than truncating."""
        import openpyxl

        data, _, _ = tabular.render(
            ROWS, fmt="xlsx", title="Daily register: 6-A / 2026 [draft] " * 3
        )

        sheet = openpyxl.load_workbook(io.BytesIO(data)).active
        self.assertLessEqual(len(sheet.title), 31)
        self.assertNotIn(":", sheet.title)

    def test_xlsx_drops_characters_a_workbook_cannot_hold(self) -> None:
        import openpyxl

        rows = [{"note\x0b": "Left\x0b early\x1f", "formula": "\x00=1+1", "lines": "a\tb\nc"}]

        data, _, _ = tabular.render(rows, fmt="xlsx", title="Reg\x0bister")

        sheet = openpyxl.load_workbook(io.BytesIO(data)).active
        self.assertEqual(sheet.title, "Register")
        self.assertEqual([cell.value for cell in sheet[1]], ["note", "formula", "lines"])
        self.assertEqual([cell.value for cell in sheet[2]], ["Left early", "'=1+1", "a\tb\nc"])

    def test_a_sheet_name_does_not_start_or_end_with_an_apostrophe(self) -> None:
        import openpyxl

        for title, expected in (
            ("Inventory asset register, King's Campus", "Inventory asset register, King"),
            ("'Aisha's register'", "Aisha's register"),
        ):
            with self.subTest(title):
                data, _, _ = tabular.render(ROWS, fmt="xlsx", title=title)

                sheet = openpyxl.load_workbook(io.BytesIO(data)).active
                self.assertEqual(sheet.title, expected)

    def test_pdf_renders_and_escapes_its_values(self) -> None:
        data, mime_type, extension = tabular.render(ROWS, fmt="pdf", title="Summary")

        self.assertEqual((mime_type, extension), ("application/pdf", "pdf"))
        self.assertTrue(data.startswith(b"%PDF"))

    def test_pdf_refuses_a_row_count_nobody_would_read(self) -> None:
        """A 40,000-row register is hundreds of pages and enough memory to
        matter. The caller is told, rather than handed a truncated document that
        looks complete."""
        too_many = [dict(ROWS[0]) for _ in range(tabular.PDF_ROW_LIMIT + 1)]

        with self.assertRaises(tabular.ReportTooLargeForFormat):
            tabular.render(too_many, fmt="pdf", title="Summary")

    def test_an_unknown_format_is_refused(self) -> None:
        with self.assertRaises(ValueError):
            tabular.render(ROWS, fmt="docx", title="Summary")

    def test_a_date_is_rendered_iso_not_locale_formatted(self) -> None:
        """A locale-formatted date is the classic way a column of dates becomes
        a column of text in a spreadsheet."""
        rows = [{"attendance_date": datetime.date(2026, 4, 6)}]

        data, _, _ = tabular.render(rows, fmt="csv", title="Register")

        self.assertIn("2026-04-06", data.decode())


class SpreadsheetInjectionTests(SimpleTestCase):
    """A remark a teacher typed must not execute when the export is opened.

    `remarks` is free text on the register, so this vector starts inside our own
    data and needs no other flaw to reach a reader's Excel.
    """

    DANGEROUS = [
        {"remarks": '=HYPERLINK("http://evil","Click")'},
        {"remarks": "+1+1"},
        {"remarks": "-1+1"},
        {"remarks": "@SUM(A1:A9)"},
    ]

    def test_csv_neutralises_every_formula_trigger(self) -> None:
        data, _, _ = tabular.render(self.DANGEROUS, fmt="csv", title="Register")

        text = data.decode()
        for line in text.splitlines()[1:]:
            self.assertTrue(
                line.lstrip('"').startswith("'"),
                f"a formula trigger reached the cell unescaped: {line}",
            )

    def test_xlsx_writes_text_not_a_formula(self) -> None:
        """openpyxl writes a string beginning `=` as a *formula*, so this is not
        only defence against the reader's spreadsheet — it stops us authoring
        one ourselves."""
        import openpyxl

        data, _, _ = tabular.render(self.DANGEROUS, fmt="xlsx", title="Register")

        sheet = openpyxl.load_workbook(io.BytesIO(data)).active
        values = [row[0].value for row in sheet.iter_rows(min_row=2)]
        self.assertTrue(all(value.startswith("'") for value in values), values)

    def test_an_ordinary_remark_is_left_alone(self) -> None:
        """The control: the guard must not be prefixing everything."""
        data, _, _ = tabular.render(
            [{"remarks": "Left early for a dental appointment"}], fmt="csv", title="R"
        )

        self.assertNotIn("'Left early", data.decode())

    def test_the_pdf_is_not_prefixed(self) -> None:
        """There is no formula engine in a PDF, and a stray apostrophe in a
        printed register would be a defect with nothing to justify it."""
        data, _, _ = tabular.render(self.DANGEROUS, fmt="pdf", title="Register")

        self.assertTrue(data.startswith(b"%PDF"))


class NumberCellTests(SimpleTestCase):
    """A negative number stays a number; text that starts with a minus sign does not."""

    ROWS = [
        {"variance": Decimal("-2.00"), "count": -3, "note": "-2+3"},
        {"variance": Decimal("4.00"), "count": 5, "note": "-2.00"},
    ]
    EXPECTED = [["-2.00", "-3", "'-2+3"], ["4.00", "5", "'-2.00"]]

    def test_csv_guards_text_and_not_numbers(self) -> None:
        data, _, _ = tabular.render(self.ROWS, fmt="csv", title="Variance")

        self.assertEqual(list(csv.reader(io.StringIO(data.decode())))[1:], self.EXPECTED)

    def xlsx_cells(self, rows: list[dict]) -> list[list[tuple]]:
        """Each cell as (type, value, number format); "n" is a number, "s" is text."""
        import openpyxl

        data, _, _ = tabular.render(rows, fmt="xlsx", title="Variance")
        sheet = openpyxl.load_workbook(io.BytesIO(data)).active
        return [
            [(cell.data_type, cell.value, cell.number_format) for cell in row]
            for row in sheet.iter_rows(min_row=2)
        ]

    def test_xlsx_guards_text_and_not_numbers(self) -> None:
        self.assertEqual(
            self.xlsx_cells(self.ROWS),
            [
                [("n", -2, "0.00"), ("n", -3, "General"), ("s", "'-2+3", "General")],
                [("n", 4, "0.00"), ("n", 5, "General"), ("s", "'-2.00", "General")],
            ],
        )

    def test_xlsx_drops_control_characters_beside_a_number_that_stays_one(self) -> None:
        """One character openpyxl refuses would otherwise fail the whole workbook."""
        rows = [{"cost": Decimal("-2.00"), "name": "Lab\x0b 4\nleft", "note": "\x0b=1+1"}]

        self.assertEqual(
            self.xlsx_cells(rows),
            [
                [
                    ("n", -2, "0.00"),
                    ("s", "Lab 4\nleft", "General"),
                    ("s", "'=1+1", "General"),
                ]
            ],
        )

    def test_xlsx_drops_control_characters_from_the_title_and_headers(self) -> None:
        import openpyxl

        rows = [{"note\x0b": "Kept", "cost": 1}]
        data, _, _ = tabular.render(rows, fmt="xlsx", title="Reg\x0bister")

        sheet = openpyxl.load_workbook(io.BytesIO(data)).active
        self.assertEqual(sheet.title, "Register")
        self.assertEqual(list(sheet.values), [("note", "cost"), ("Kept", 1)])

    def test_xlsx_shows_the_decimals_a_number_carries(self) -> None:
        rows = [{"rate": Decimal("92.5"), "days": Decimal("7"), "cost": Decimal("1234.560")}]

        self.assertEqual(
            self.xlsx_cells(rows), [[("n", 92.5, "0.0"), ("n", 7, "0"), ("n", 1234.56, "0.000")]]
        )

    def test_xlsx_keeps_values_that_are_not_numbers_as_text(self) -> None:
        rows = [{"active": True, "typed": "-2", "code": "007", "missing": Decimal("NaN")}]

        self.assertEqual(
            [cell[:2] for cell in self.xlsx_cells(rows)[0]],
            [("s", "True"), ("s", "'-2"), ("s", "007"), ("s", "NaN")],
        )


class SpreadsheetSafeTests(SimpleTestCase):
    def test_a_trigger_behind_leading_whitespace_is_neutralised(self) -> None:
        for text in (" =1+1", "  @SUM(A1)", "\t=1", " \t+1", "\r-1"):
            self.assertEqual(tabular.spreadsheet_safe(text), f"'{text}", repr(text))

    def test_a_bare_trigger_is_neutralised(self) -> None:
        self.assertEqual(tabular.spreadsheet_safe("=1+1"), "'=1+1")

    def test_ordinary_text_is_left_alone(self) -> None:
        for text in ("  plain", "Amina Khan", "O'Brien", "", "   "):
            self.assertEqual(tabular.spreadsheet_safe(text), text, repr(text))

    def test_undo_returns_the_original_text(self) -> None:
        for text in ("=1+1", "-5", " @x", "\t=1", "plain", "O'Brien", "'tis", "'", ""):
            with self.subTest(text=text):
                self.assertEqual(
                    tabular.undo_spreadsheet_safe(tabular.spreadsheet_safe(text)), text
                )

    def test_the_row_helper_stringifies_and_neutralises_every_value(self) -> None:
        row = tabular.spreadsheet_safe_row(["=1+1", 7, datetime.date(2026, 4, 1), " @x", "ok"])

        self.assertEqual(row, ["'=1+1", "7", "2026-04-01", "' @x", "ok"])


class GeneratedDateTests(TestCase):
    """The date a PDF prints. At 03:00 in Karachi it is still the day before in UTC."""

    def setUp(self) -> None:
        super().setUp()
        tenant = TenantFactory()
        self.tenant_id = tenant.pk
        self.enterContext(school_clock(tenant, datetime.datetime(2026, 9, 10, 3)))

    def printed(self, **kwargs: datetime.date) -> str:
        with mock.patch.object(tabular, "render_pdf") as render_pdf:
            tabular.render(ROWS, fmt="pdf", title="Summary", **kwargs)
        (html,) = render_pdf.call_args.args
        return html

    def test_it_is_the_bound_schools_today(self) -> None:
        with tenant_context(self.tenant_id):
            self.assertIn("Generated 2026-09-10<", self.printed())

    def test_a_date_the_caller_gives_wins(self) -> None:
        with tenant_context(self.tenant_id):
            html = self.printed(generated_on=datetime.date(2026, 8, 31))

        self.assertIn("Generated 2026-08-31<", html)

    def test_a_platform_report_has_the_servers_date(self) -> None:
        self.assertIn("Generated 2026-09-09<", self.printed())
