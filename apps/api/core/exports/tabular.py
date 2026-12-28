"""Rendering report rows into the three formats a school actually asks for.

One writer per format over one row shape, deliberately: the caller produces
rows, and everything here only decides how they are laid out. That is what makes
adding a format a formatter rather than a query, and it is why the numbers in a
CSV, a spreadsheet and a printed PDF cannot drift apart — a school that
reconciles an exported register against a printed one is checking the school's
data, not this module's three code paths.

**Generic over `list[dict]`, and it stays that way.** This began as
`apps/attendance/exports.py` and moved here unchanged when `examinations` became
its second caller: nothing below knows what a row means, which is exactly the
property that let it move. A format-specific rule that needs to know is a rule
that belongs in the calling module.

`openpyxl` is imported lazily because it is only ever needed here; the PDF path
delegates to `core.documents.render_pdf`, which owns the harder lazy-import
constraint (WeasyPrint's system libraries exist only in CI's `test` job).
"""

from __future__ import annotations

import csv
import datetime
import io
from collections.abc import Iterable, Sequence
from decimal import Decimal

from django.utils import timezone

from core.documents import html as document_html
from core.documents.pdf import render_pdf
from core.tenancy.context import get_current_tenant_id
from core.tenancy.models import Tenant

# Each caller registers these three MIME types on its own report-export upload
# purpose; the strings live here because the renderer is what decides them.
FORMATS = {
    "csv": ("text/csv", "csv"),
    "xlsx": (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xlsx",
    ),
    "pdf": ("application/pdf", "pdf"),
}

# A PDF is paginated and read at arm's length, so it gets a hard cap that CSV and
# XLSX do not: a 40,000-row register rendered to PDF is hundreds of pages nobody
# opens and enough memory to matter, and WeasyPrint is the slowest thing in this
# module by a wide margin. The caller is told, rather than being handed a
# truncated document that looks complete.
PDF_ROW_LIMIT = 2000


class ReportTooLargeForFormat(Exception):
    """Raised when a format cannot honestly represent this many rows."""


def render(
    rows: list[dict], *, fmt: str, title: str, generated_on: datetime.date | None = None
) -> tuple[bytes, str, str]:
    """Render `rows` as `fmt`. Returns `(bytes, mime_type, extension)`.

    `generated_on` is the date a PDF prints: the bound school's today when it is not given.
    """
    return render_columns(
        rows, columns=_headers(rows), fmt=fmt, title=title, generated_on=generated_on
    )


def render_columns(
    rows: list[dict],
    *,
    columns: Sequence[str],
    fmt: str,
    title: str,
    generated_on: datetime.date | None = None,
) -> tuple[bytes, str, str]:
    """`render` for a caller that knows its columns, so a file without rows still has headers."""
    if fmt not in FORMATS:
        raise ValueError(f"Unknown export format {fmt!r}")
    mime_type, extension = FORMATS[fmt]

    if fmt == "csv":
        return _csv(rows, headers=columns), mime_type, extension
    if fmt == "xlsx":
        return _xlsx(rows, headers=columns, title=title), mime_type, extension
    data = _pdf(rows, headers=columns, title=title, generated_on=generated_on or _today())
    return data, mime_type, extension


def _today() -> datetime.date:
    """The bound school's date. The server's (UTC) for a platform report, which has no school."""
    tenant_id = get_current_tenant_id()
    if tenant_id is None:
        return timezone.localdate()
    return Tenant.objects.get(pk=tenant_id).local_date()


def _headers(rows: list[dict]) -> list[str]:
    """Column order taken from the first row.

    Every row in a report comes from one `.values()` call, so the keys are
    uniform and insertion-ordered — the order `reports.py` wrote them in, which
    is the order a reader expects rather than an alphabetical scramble.
    """
    return list(rows[0]) if rows else []


def _cell(value: object) -> str:
    """A display string for one cell.

    Dates are ISO rather than locale-formatted: an export is read by a
    spreadsheet at least as often as by a person, and a locale-formatted date is
    the classic way a column of dates becomes a column of text.
    """
    if value is None:
        return ""
    if isinstance(value, datetime.date | datetime.time):
        return value.isoformat()
    return str(value)


# OWASP's CSV-injection set, plus the two whitespace characters Excel strips
# before parsing — a cell starting with a tab or carriage return followed by `=`
# is still a formula.
_FORMULA_TRIGGERS = ("=", "+", "-", "@", "\t", "\r")


def spreadsheet_safe(text: str) -> str:
    """Neutralise a value a spreadsheet would otherwise execute as a formula.

    `remarks` is free text a teacher types at the register, so a remark reading
    `=HYPERLINK("http://evil","Click")` executes the moment someone opens the
    export in Excel, Sheets or LibreOffice — a client-side execution vector that
    starts inside our own data and needs no other flaw. The same holds for the
    student and staff roster exports, whose names are user-typed and which write
    cells directly rather than through `render`, so they call this themselves.

    The leading apostrophe is the standard mitigation: every major spreadsheet
    reads it as "the rest is text" and hides it in the cell. It does show in a
    raw CSV opened in a text editor, which is the accepted cost — a visible
    apostrophe is a far smaller problem than a live formula.

    **Not applied to the PDF**, which escapes HTML instead: there is no formula
    engine in a PDF, and a stray apostrophe in a printed register would be a
    defect with nothing to justify it.

    A trigger behind leading spaces counts too: some spreadsheets skip leading
    whitespace before deciding a cell is a formula, so ``" =1+1"`` is neutralised
    just like ``"=1+1"``. The apostrophe always goes in front of the original text.

    It sees only text, so it cannot tell a typed ``-2`` from a negative number:
    `render` leaves numbers out of it, through `_spreadsheet_cell` for CSV and
    `_xlsx_value` for XLSX.
    """
    if text.startswith(_FORMULA_TRIGGERS) or text.lstrip().startswith(_FORMULA_TRIGGERS):
        return f"'{text}"
    return text


def undo_spreadsheet_safe(text: str) -> str:
    """The value `spreadsheet_safe` was given, for reading an export back in.

    Text it would not have written itself is returned as it is, `'tis` for example.
    """
    original = text.removeprefix("'")
    return original if spreadsheet_safe(original) == text else text


def spreadsheet_safe_row(values: Iterable[object]) -> list[str]:
    """One roster-export CSV row: every value as text, each neutralised.

    For the streaming roster exports (students, staff), which write cells straight
    to a `csv.writer` row by row. They deliberately do not go through `render()`,
    which buffers every row as a dict and writes a "no rows matched" body for an
    empty export — that would change both their memory profile and their output.
    """
    return [spreadsheet_safe(str(value)) for value in values]


def _spreadsheet_cell(value: object) -> str:
    """One cell as text: typed text is neutralised, a number is not.

    An `int` or `Decimal` cannot hold a formula, and an apostrophe in front of
    `-2.00` would turn it into text that a SUM skips. The original value decides,
    so a string that only looks like a number is still neutralised.
    """
    text = _cell(value)
    return text if isinstance(value, int | Decimal) else spreadsheet_safe(text)


def _xlsx_value(value: object) -> str | int | Decimal:
    """A number as itself, since a SUM skips a number stored as text; the rest as text."""
    if isinstance(value, Decimal) and value.is_finite():
        return value
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    return _spreadsheet_cell(value)


def _decimal_format(value: Decimal) -> str:
    """The number format that shows the decimals the value carries: 5.00, not 5."""
    places = -int(value.as_tuple().exponent)
    return f"0.{'0' * places}" if places > 0 else "0"


def _csv(rows: list[dict], *, headers: Sequence[str]) -> bytes:
    buffer = io.StringIO()
    if not headers:
        # An empty file is indistinguishable from a failed export when someone
        # opens it, so it says which it is.
        buffer.write("no rows matched this report\n")
        return buffer.getvalue().encode()

    writer = csv.DictWriter(buffer, fieldnames=headers)
    writer.writeheader()
    writer.writerows({key: _spreadsheet_cell(value) for key, value in row.items()} for row in rows)
    return buffer.getvalue().encode()


def _xlsx(rows: list[dict], *, headers: Sequence[str], title: str) -> bytes:
    import openpyxl
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    def writable(text: str) -> str:
        # openpyxl refuses the whole workbook over one control character in one cell.
        return ILLEGAL_CHARACTERS_RE.sub("", text)

    workbook = openpyxl.Workbook()
    sheet = workbook.active
    # Excel refuses a sheet name over 31 characters or containing []:*?/\, and
    # fails the whole save rather than truncating — so the title is sanitised
    # here instead of being trusted.
    sheet.title = _sheet_name(writable(title))

    if not headers:
        sheet["A1"] = "no rows matched this report"
        return _workbook_bytes(workbook)

    sheet.append([writable(header) for header in headers])
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    # Freeze the header so a scrolled register still says which column is which
    # — the one affordance that makes a wide export usable at all.
    sheet.freeze_panes = "A2"

    for row_index, row in enumerate(rows, start=2):
        for column_index, header in enumerate(headers, start=1):
            value = row.get(header)
            if not isinstance(value, int | Decimal):
                value = writable(_cell(value))
            # openpyxl writes a string beginning `=` as a *formula*, so this is
            # not merely defence against the reader's spreadsheet — it is what
            # stops us writing one ourselves. Removal comes first: it can expose a `=`.
            value = _xlsx_value(value)
            cell = sheet.cell(row=row_index, column=column_index, value=value)
            if isinstance(value, Decimal):
                cell.number_format = _decimal_format(value)

    for index, header in enumerate(headers, start=1):
        widest = max((len(_cell(row.get(header))) for row in rows), default=0)
        sheet.column_dimensions[get_column_letter(index)].width = min(
            max(len(header), widest) + 2, 40
        )

    return _workbook_bytes(workbook)


def _workbook_bytes(workbook) -> bytes:
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _sheet_name(title: str) -> str:
    for character in "[]:*?/\\":
        title = title.replace(character, "-")
    # Excel also refuses an apostrophe at either end, and the cut can leave one there.
    return title[:31].strip("'") or "Report"


def _pdf(
    rows: list[dict], *, headers: Sequence[str], title: str, generated_on: datetime.date
) -> bytes:
    if len(rows) > PDF_ROW_LIMIT:
        raise ReportTooLargeForFormat(
            f"{len(rows)} rows is too many to print; export CSV or XLSX instead "
            f"(the PDF limit is {PDF_ROW_LIMIT})."
        )

    # **Every value escaped**, through `core.documents.html`, which is
    # escape-by-default and has no `raw()` to reach for. These are student and
    # staff names straight out of the database, and a name containing `&` or `<`
    # would otherwise break the table silently — a register missing a row is
    # worse than one that fails.
    header_html = "".join(f"<th>{document_html.text(_readable(header))}</th>" for header in headers)
    body_html = "".join(
        "<tr>"
        + "".join(f"<td>{document_html.text(_cell(row.get(header)))}</td>" for header in headers)
        + "</tr>"
        for row in rows
    )
    if not rows:
        width = max(len(headers), 1)
        body_html = f'<tr><td colspan="{width}">no rows matched this report</td></tr>'
        header_html = header_html or "<th>Result</th>"

    document = f"""
    <html>
      <head>
        <meta charset="utf-8" />
        <style>
          @page {{ size: A4 landscape; margin: 12mm; }}
          body {{ font-family: sans-serif; font-size: 9pt; }}
          h1 {{ font-size: 14pt; margin: 0 0 2mm; }}
          .generated {{ color: #555; font-size: 8pt; margin: 0 0 4mm; }}
          table {{ border-collapse: collapse; width: 100%; }}
          th, td {{ border: 0.4pt solid #999; padding: 1.2mm 1.8mm; text-align: left; }}
          /* Repeat the header on every page: a printed register whose columns
             are only labelled on page one is unreadable from page two. */
          thead {{ display: table-header-group; }}
          tr {{ page-break-inside: avoid; }}
        </style>
      </head>
      <body>
        <h1>{document_html.text(title)}</h1>
        <p class="generated">Generated {generated_on.isoformat()}</p>
        <table>
          <thead><tr>{header_html}</tr></thead>
          <tbody>{body_html}</tbody>
        </table>
      </body>
    </html>
    """
    # The document sets its own landscape `@page`, so `render_pdf` leaves it be.
    return render_pdf(document)


def _readable(header: str) -> str:
    """`total_late_minutes` -> `Total late minutes`, for a printed heading.

    Only for the PDF: CSV and XLSX keep the machine names, because something
    downstream parses those and a prettified header is a broken import.
    """
    return header.replace("_", " ").capitalize()
