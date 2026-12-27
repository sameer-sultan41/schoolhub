"""The .xlsx a clerk fills in: headings, the school's own classes to pick from, and help."""

from __future__ import annotations

import io
from collections.abc import Iterable
from typing import TYPE_CHECKING

from apps.student_management.models import Gender, Relationship
from apps.student_management.student_imports.columns import (
    COLUMNS,
    GUARDIAN_PREFIX,
    MAX_IMPORT_ROWS,
    SECOND_GUARDIAN_PREFIX,
    SHEET_NAME,
)
from apps.student_management.student_imports.lookups import (
    active_classes,
    active_sections,
    reachable_campuses,
)
from core.exports.tabular import spreadsheet_safe
from core.rbac.models import User

if TYPE_CHECKING:
    from openpyxl.worksheet.worksheet import Worksheet

TEMPLATE_FILENAME = "student-import-template.xlsx"
LISTS_SHEET = "Lists"
HELP_SHEET = "How to fill"

TEXT_FORMAT = "@"
DATE_FORMAT = "yyyy-mm-dd"
_DATE_COLUMNS = frozenset({"date_of_birth", "admission_date"})
_COLUMN_WIDTH = 20
_HELP_WIDTH = 90

GENERAL_HELP = (
    "Fill the Students sheet with one row for each student.",
    "Brothers and sisters: type the same guardian details in each row.",
    f"One file can have at most {MAX_IMPORT_ROWS} students.",
    'Save the file as .xlsx. A plain "CSV" loses Urdu names; "CSV UTF-8" keeps them.',
)


def build_template(user: User) -> bytes:
    """Holds the campuses the user may import to, and no student."""
    # Lazy, as `core.exports.tabular` imports it: only this needs it.
    import openpyxl
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    campuses = reachable_campuses(user)
    sections = active_sections(campuses)
    classes = active_classes()

    workbook = openpyxl.Workbook()
    students = workbook.active
    assert students is not None  # A new workbook has one sheet.
    students.title = SHEET_NAME
    lists = workbook.create_sheet(LISTS_SHEET)
    guide = workbook.create_sheet(HELP_SHEET)
    bold = Font(bold=True)

    for index, column in enumerate(COLUMNS, start=1):
        cell = students.cell(row=1, column=index, value=column.name)
        cell.font = Font(bold=column.required)
        dimension = students.column_dimensions[get_column_letter(index)]
        dimension.width = _COLUMN_WIDTH
        if column.as_text:
            dimension.number_format = TEXT_FORMAT
        elif column.name in _DATE_COLUMNS:
            dimension.number_format = DATE_FORMAT
    students.freeze_panes = "A2"

    choices = {
        "campus_code": [campus.code for campus in campuses],
        "class": [school_class.name for school_class in classes],
        "section": list(dict.fromkeys(section.name for section in sections)),
        "gender": Gender.values,
        "relationship": Relationship.values,
    }
    for index, (heading, values) in enumerate(choices.items(), start=1):
        _write_column(lists, index, heading, values)
        _offer(students, index, heading, count=len(values))
    # Which section belongs to which class and campus, beside the plain lists.
    start = len(choices) + 2
    _write_column(lists, start, "campus", [section.campus.code for section in sections])
    _write_column(lists, start + 1, "its class", [s.school_class.name for s in sections])
    _write_column(lists, start + 2, "class code", [s.school_class.code or "" for s in sections])
    _write_column(lists, start + 3, "its section", [section.name for section in sections])
    for heading_cell in lists[1]:
        heading_cell.font = bold

    for line in GENERAL_HELP:
        guide.append([line])
    guide.append([])
    guide.append(["Column", "Needed", "What to type"])
    for heading_cell in guide[guide.max_row]:
        heading_cell.font = bold
    for column in COLUMNS:
        guide.append([column.name, "yes" if column.required else "", column.help])
    guide.column_dimensions["A"].width = _COLUMN_WIDTH * 2
    guide.column_dimensions["C"].width = _HELP_WIDTH

    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _write_column(sheet: Worksheet, index: int, heading: str, values: Iterable[str]) -> None:
    for row, value in enumerate([heading, *values], start=1):
        cell = sheet.cell(row=row, column=index, value=spreadsheet_safe(value))
        cell.number_format = TEXT_FORMAT


def _offer(students: Worksheet, list_index: int, heading: str, *, count: int) -> None:
    """A drop-down from one column of the Lists sheet. It suggests and never refuses."""
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.datavalidation import DataValidation

    if not count:
        return
    source = get_column_letter(list_index)
    validation = DataValidation(
        type="list",
        formula1=f"{LISTS_SHEET}!${source}$2:${source}${count + 1}",
        allow_blank=True,
        showErrorMessage=False,
    )
    offered = {heading, f"{GUARDIAN_PREFIX}{heading}", f"{SECOND_GUARDIAN_PREFIX}{heading}"}
    for index, column in enumerate(COLUMNS, start=1):
        if column.name in offered:
            letter = get_column_letter(index)
            validation.add(f"{letter}2:{letter}{MAX_IMPORT_ROWS + 1}")
    students.add_data_validation(validation)
