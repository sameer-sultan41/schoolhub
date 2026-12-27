"""A small school and a valid row, which each test changes in one way."""

from __future__ import annotations

import csv
import io
import json

from django.core.files.uploadedfile import SimpleUploadedFile

from apps.school_organization.models import SessionStatus
from apps.school_organization.tests.factories import (
    AcademicSessionFactory,
    ClassFactory,
    SectionFactory,
)
from apps.student_management.student_imports.columns import COLUMNS, IMPORT_PERMISSION
from apps.student_management.student_imports.lookups import Lookups, load_lookups
from apps.student_management.student_imports.plan import FilePlan, plan_file
from apps.student_management.student_imports.rows import read_file
from apps.student_management.student_imports.save import RowSaver
from apps.student_management.tests.base import StudentManagementAPITestCase
from core.jobs.models import BackgroundJob
from core.jobs.tests.base import run_on_commit
from core.tenancy.context import tenant_atomic, tenant_context

URL = "/api/v1/student-imports"

ROW = {
    "first_name": "Zara",
    "last_name": "Khan",
    "date_of_birth": "2015-06-01",
    "gender": "female",
    "admission_date": "2026-04-05",
    "campus_code": "MAIN",
    "class": "Grade 1",
    "section": "Blue",
    "guardian_relationship": "father",
    "guardian_first_name": "Omar",
    "guardian_last_name": "Khan",
    "guardian_phone": "0300 1234567",
}

SECOND_GUARDIAN = {
    "guardian2_relationship": "mother",
    "guardian2_first_name": "Hina",
    "guardian2_last_name": "Khan",
    "guardian2_phone": "0300 7654321",
}


def csv_file(*rows: dict[str, str]) -> bytes:
    """Each row is `ROW` with these cells changed."""
    text = io.StringIO()
    writer = csv.DictWriter(text, [column.name for column in COLUMNS], restval="")
    writer.writeheader()
    writer.writerows({**ROW, **row} for row in rows)
    return text.getvalue().encode()


def child(first_name: str, **cells: str) -> dict[str, str]:
    """Another student of the same family."""
    return {"first_name": first_name, **cells}


class ImportSchoolMixin:
    """For a test case whose `setUp` makes `self.tenant`, `self.user` and `self.campus`."""

    lookups: Lookups  # what the last `plan` was made from

    def build_school(self) -> None:
        with tenant_atomic(self.tenant.id):
            self.campus.code = "MAIN"
            self.campus.save(update_fields=["code"])
            self.session = AcademicSessionFactory(
                tenant=self.tenant, is_current=True, status=SessionStatus.ACTIVE
            )
            self.grade = ClassFactory(tenant=self.tenant, name="Grade 1", code="G1")
            self.section = SectionFactory(
                tenant=self.tenant, school_class=self.grade, campus=self.campus, name="Blue"
            )

    def plan(self, *rows: dict[str, str], date_format: str = "iso") -> FilePlan:
        with tenant_atomic(self.tenant.id):
            self.lookups = load_lookups(actor_id=self.user.pk, session_id=self.session.pk)
            return plan_file(
                read_file(filename="students.csv", data=csv_file(*rows)),
                lookups=self.lookups,
                date_format=date_format,
            )

    def saver(self, plan: FilePlan) -> RowSaver:
        """For the plan just made."""
        return RowSaver(
            tenant_id=self.tenant.id,
            actor_id=self.user.pk,
            lookups=self.lookups,
            reserved_numbers=plan.typed_numbers,
        )


class StudentImportTestCase(ImportSchoolMixin, StudentManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.build_school()

    def assert_issues(self, plan: FilePlan, *expected: tuple[str, str]) -> None:
        """The refused cells, as (row in the file, column)."""
        self.assertEqual([(issue.row, issue.field) for issue in plan.issues], list(expected))

    @staticmethod
    def file(content: bytes, name: str = "students.csv") -> SimpleUploadedFile:
        return SimpleUploadedFile(name, content)

    def upload(self, content: bytes, *, name: str = "students.csv", mode: str = "check", **form):
        file = self.file(content, name)
        return run_on_commit(
            self,
            lambda: self.client.post(URL, {"file": file, "mode": mode, **form}, format="multipart"),
        )

    def job(self, content: bytes, **options) -> BackgroundJob:
        """The finished job of an accepted upload."""
        response = self.upload(content, **options)
        self.assertEqual(response.status_code, 202, response.content)
        with tenant_context(self.tenant.id):
            return BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])

    def allow_import(self) -> None:
        self.allow(IMPORT_PERMISSION)

    def assert_no_cell_text(self, value: object, *cells: str) -> None:
        text = json.dumps(value, ensure_ascii=False, default=str)
        for cell in cells:
            self.assertNotIn(cell, text)
