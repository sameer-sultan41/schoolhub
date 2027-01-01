"""Reading an uploaded bulk-import file (CSV or .xlsx) into row dicts.

The one parser every importer shares — students, staff, attendance registers and
exam marks all take "a spreadsheet a school already has" — so the details that are
silently wrong in a reimplementation live once: the BOM Excel's "CSV UTF-8" adds,
openpyxl's read-only/data-only flags, date cells, and row numbers that match what
the user's spreadsheet shows even after a skipped blank row.

Rows are keyed by the file's own header names (whitespace-stripped). One reserved key
rides along on every row: ROW_NUMBER_KEY, the row's real line/sheet row as a string,
for the error report. For a CSV record whose quoted cell spans several lines, that is
the record's *last* physical line (csv.reader.line_num's documented behaviour).
"""

from __future__ import annotations

import csv
import datetime
import io
import itertools
import zipfile
import zlib
from collections.abc import Sequence
from xml.etree import ElementTree

from django.core.files.uploadedfile import UploadedFile

from core.api.exceptions import DomainRuleViolation

ROW_NUMBER_KEY = "__row_number__"

#: The largest import file any importer accepts. The file is read once into its job's
#: payload, never served back out; 5 MB covers a multi-thousand-row spreadsheet.
MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024


class ImportFileError(ValueError):
    """The whole file is unreadable. ``str()`` is shown to the importing user."""


class TooManyRowsError(ImportFileError):
    """The file has more rows than ``max_rows``; reading stopped there."""


def parse_rows(
    *,
    filename: str,
    data: bytes,
    required_columns: Sequence[str] = (),
    sheet_name: str | None = None,
    max_rows: int | None = None,
) -> list[dict[str, str]]:
    """``sheet_name`` is the sheet a template keeps its rows on; a workbook without it is read
    from the sheet it was saved on. Reading stops just past ``max_rows``: a small .xlsx can hold
    far more text than its size says."""
    if filename.lower().endswith(".xlsx"):
        header, rows = _parse_xlsx(data, sheet_name, max_rows)
    else:
        header, rows = _parse_csv(data, max_rows)
    if required_columns:
        if header is None:
            raise ImportFileError("The file is empty — it needs a header row.")
        missing = [column for column in required_columns if column not in header]
        if missing:
            raise ImportFileError(
                f"Missing required column(s): {', '.join(missing)}. "
                "Header names must match the template exactly."
            )
    if max_rows is not None and len(rows) > max_rows:
        raise TooManyRowsError(
            f"One file can have at most {max_rows} rows. Split it into smaller files."
        )
    return rows


def count_rows(*, filename: str, data: bytes) -> int:
    """How many data rows the file holds; 0 when it is unreadable (the import job reports why).

    An upload's quota check uses it, before any job exists.
    """
    try:
        return len(parse_rows(filename=filename, data=data))
    except ImportFileError:
        return 0


def _parse_csv(
    data: bytes, max_rows: int | None = None
) -> tuple[list[str] | None, list[dict[str, str]]]:
    try:
        # utf-8-sig strips a BOM if Excel's "CSV UTF-8" added one.
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ImportFileError(
            'The file is not UTF-8 text. In Excel, save it as "CSV UTF-8" or as .xlsx.'
        ) from exc
    # newline="" is what the csv docs ask for; it also reads CR-only files ("CSV (Macintosh)").
    reader = csv.DictReader(io.StringIO(text, newline=""))
    rows: list[dict[str, str]] = []
    try:
        if reader.fieldnames is None:
            return None, []
        reader.fieldnames = [name.strip() for name in reader.fieldnames]
        for row in reader:
            entry = {k: (v or "") for k, v in row.items() if k is not None}
            # Excel saves formatted but empty rows as commas; the .xlsx reader drops them too.
            if not any(value.strip() for value in entry.values()):
                continue
            # DictReader skips a fully blank line; line_num still counts it.
            entry[ROW_NUMBER_KEY] = str(reader.line_num)
            rows.append(entry)
            if max_rows is not None and len(rows) > max_rows:
                break
    except csv.Error as exc:
        # In practice a cell over csv.field_size_limit(), often from an unclosed quote.
        raise ImportFileError(
            "The file could not be read as CSV: a cell is too long, or a quotation mark is not "
            'closed. Correct it, or save the file as "CSV UTF-8" or as .xlsx.'
        ) from exc
    return list(reader.fieldnames), rows


#: What openpyxl 3.1 and the zip and XML readers under it raise on a damaged or foreign file.
_UNREADABLE_WORKBOOK_ERRORS = (
    zipfile.BadZipFile,
    zlib.error,
    EOFError,  # a part cut short
    RuntimeError,  # an encrypted part, or an unknown compression method
    OSError,  # no workbook inside, as in a renamed .docx
    ElementTree.ParseError,
    # A missing part, or one with values openpyxl does not expect.
    LookupError,
    AttributeError,
    TypeError,
    ValueError,
)


def _parse_xlsx(
    data: bytes, sheet_name: str | None = None, max_rows: int | None = None
) -> tuple[list[str] | None, list[dict[str, str]]]:
    # Only openpyxl's own work is inside the `try`, so a mistake in ours is not blamed on the file.
    try:
        sheet_rows = _read_sheet_rows(data, sheet_name, max_rows)
    except _UNREADABLE_WORKBOOK_ERRORS as exc:
        raise ImportFileError("The file is not a readable .xlsx workbook.") from exc
    if not sheet_rows:
        return None, []
    header = [str(cell).strip() if cell is not None else "" for cell in sheet_rows[0][1]]
    return header, [
        _xlsx_row(header, values, sheet_row=sheet_row) for sheet_row, values in sheet_rows[1:]
    ]


def _read_sheet_rows(
    data: bytes, sheet_name: str | None, max_rows: int | None
) -> list[tuple[int, tuple[object, ...]]]:
    """The named (or active) sheet's first row, then its non-blank rows, each with its number."""
    import openpyxl
    from openpyxl.chartsheet import Chartsheet

    workbook = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        named = sheet_name is not None and sheet_name in workbook.sheetnames
        sheet = workbook[sheet_name] if named else workbook.active
        if sheet is None or isinstance(sheet, Chartsheet):
            raise ValueError("The sheet holds no cells.")
        # Read-only mode trusts the file's stored size record, which some exporters
        # omit or get wrong (rows silently truncated, or only the header read).
        sheet.reset_dimensions()
        filled = (
            (sheet_row, values)
            for sheet_row, values in enumerate(sheet.iter_rows(values_only=True), start=1)
            if sheet_row == 1 or any(value is not None for value in values)
        )
        # The header, the allowed rows, and one more to show there were too many.
        return list(filled if max_rows is None else itertools.islice(filled, max_rows + 2))
    finally:
        workbook.close()


def _xlsx_row(header: list[str], values: tuple[object, ...], *, sheet_row: int) -> dict[str, str]:
    """A short row is padded with blanks, as csv.DictReader does (restval)."""
    padded = (*values, *([None] * (len(header) - len(values))))
    entry = {header[i]: _cell_text(padded[i]) for i in range(len(header))}
    entry[ROW_NUMBER_KEY] = str(sheet_row)
    return entry


# Excel stores a time-only cell as a day-fraction on its epoch; openpyxl normally hands
# back datetime.time for it, but a cell with an unusual number format can arrive as a
# datetime on one of these dates instead.
_EXCEL_EPOCH_DATES = frozenset({datetime.date(1899, 12, 30), datetime.date(1900, 1, 1)})


def _cell_text(value: object) -> str:
    """A cell as the text a user would have typed.

    - A datetime is a *date* cell: it becomes ``YYYY-MM-DD`` and any time of day is
      dropped, since every importer reads a date column with ``date.fromisoformat``
      and an ``...T08:30:00`` string would fail all of them. The one exception is a
      datetime on Excel's epoch date, which is a time-only cell in disguise and
      becomes ``HH:MM:SS`` so a time column (attendance check-in/out) still parses.
    - A ``datetime.time`` cell stays ``HH:MM:SS`` (what ``time.fromisoformat`` reads).
    - A ``datetime.date`` becomes ``YYYY-MM-DD``; everything else is ``str(value)``.
    """
    if value is None:
        return ""
    if isinstance(value, datetime.datetime):
        if value.date() in _EXCEL_EPOCH_DATES:
            return value.time().isoformat()
        return value.date().isoformat()
    if isinstance(value, datetime.date):
        return value.isoformat()
    if isinstance(value, datetime.time):
        return value.isoformat()
    return str(value)


def read_import_file(upload: UploadedFile) -> bytes:
    """The uploaded file's bytes; a 422 on `file` when it is over `MAX_IMPORT_FILE_BYTES`."""
    content = upload.read()
    if len(content) > MAX_IMPORT_FILE_BYTES:
        raise DomainRuleViolation(
            {"file": f"Import file exceeds the {MAX_IMPORT_FILE_BYTES}-byte limit."}
        )
    return content
