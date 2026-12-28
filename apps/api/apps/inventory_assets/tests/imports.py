"""Uploading a spreadsheet and reading its report, shared by the import tests."""

from __future__ import annotations

import io
from collections.abc import Iterator
from contextlib import contextmanager
from unittest.mock import patch

import openpyxl
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl.worksheet._read_only import ReadOnlyWorksheet

from apps.inventory_assets.tests.base import InventoryAPITestCase
from core.jobs.models import BackgroundJob
from core.tenancy.context import tenant_context


@contextmanager
def sheet_rows_read() -> Iterator[list[tuple]]:
    """Collects each row openpyxl gives the reader, the header included."""
    read: list[tuple] = []
    iter_rows = ReadOnlyWorksheet.iter_rows

    def recording(sheet, *args, **kwargs):
        for row in iter_rows(sheet, *args, **kwargs):
            read.append(row)
            yield row

    with patch.object(ReadOnlyWorksheet, "iter_rows", recording):
        yield read


class ImportTestMixin(InventoryAPITestCase):
    import_url: str

    def valid_row(self) -> dict[str, str]:
        raise NotImplementedError

    def file(self, *rows: dict[str, str]) -> dict[str, SimpleUploadedFile]:
        """A CSV upload whose rows are valid but for the columns each one gives."""
        filled = [self.valid_row() | row for row in rows]
        columns = list(dict.fromkeys(column for row in filled for column in row))
        lines = [columns, *([row.get(column, "") for column in columns] for row in filled)]
        content = "\n".join(",".join(line) for line in lines).encode()
        return {"file": SimpleUploadedFile("rows.csv", content, content_type="text/csv")}

    def workbook(self, *, rows: int) -> dict[str, SimpleUploadedFile]:
        """An .xlsx upload of this many valid rows."""
        book = openpyxl.Workbook()
        valid = self.valid_row()
        for line in (list(valid), *[list(valid.values())] * rows):
            book.active.append(line)
        buffer = io.BytesIO()
        book.save(buffer)
        return {"file": SimpleUploadedFile("rows.xlsx", buffer.getvalue())}

    def import_rows(self, *rows: dict[str, str]) -> dict:
        job = self.run_job(self.import_url, self.file(*rows))
        self.assertEqual(job.status, "succeeded", job.error)
        return job.result

    def refused(self, result: dict) -> list[tuple[str, str]]:
        """The row and column of each error; the header is row 1."""
        return [(error["row"], error["field"]) for error in result["errors"]]

    def post_file(self, body: dict):
        return self.client.post(self.import_url, body)

    def job_count(self) -> int:
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.count()
