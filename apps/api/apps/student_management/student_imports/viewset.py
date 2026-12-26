"""`/student-imports`: check or import a file of students, and download its template."""

from __future__ import annotations

import base64
from typing import Any

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import viewsets
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from apps.student_management.student_imports.columns import (
    GUARDIAN_PHONE,
    IMPORT_JOB,
    IMPORT_PERMISSION,
    SHEET_NAME,
)
from apps.student_management.student_imports.plan import count_new_students
from apps.student_management.student_imports.rows import read_file
from apps.student_management.student_imports.serializers import (
    ImportMode,
    StudentImportRequestSerializer,
)
from apps.student_management.student_imports.template import TEMPLATE_FILENAME, build_template
from apps.student_management.tasks import check_student_import_task, import_students_task
from core.api.exceptions import DomainRuleViolation
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.tabular import FORMATS
from core.imports.tabular import ImportFileError, parse_rows, read_import_file
from core.jobs.services import IMPORT_FILE_KEY, create_job, enqueue_job
from core.tenancy.quotas import QUOTA_EXCEEDED_RESPONSE, assert_room

XLSX_MIME_TYPE = FORMATS["xlsx"][0]
CHECK_ONLY_FOR_NOW = "A file with guardians can only be checked for now."


class StudentImportViewSet(TenantScopedViewSetMixin, viewsets.GenericViewSet):
    """Answers `202` + a job; `GET /jobs/{id}` shows its progress and the report of every row."""

    required_feature = "module.students"
    required_permission = IMPORT_PERMISSION
    parser_classes = [MultiPartParser]

    @extend_schema(
        summary="Check or import students from a CSV or .xlsx file",
        request=StudentImportRequestSerializer,
        responses={
            202: OpenApiResponse(description="{'data': {'job_id': str, 'status': 'queued'}}"),
            409: QUOTA_EXCEEDED_RESPONSE,
            422: OpenApiResponse(description="An unreadable file, or a closed academic year."),
        },
    )
    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        form = StudentImportRequestSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        upload = form.validated_data["file"]
        content = read_import_file(upload)
        # The user's own file name may name a child, so it is not kept.
        extension = "xlsx" if upload.name.lower().endswith(".xlsx") else "csv"
        filename = f"students.{extension}"

        # Both only refuse, before a job exists: each row's create checks the limit again.
        if form.validated_data["mode"] == ImportMode.CHECK:
            rows, options = self._check_options(form.validated_data, filename, content)
            task = check_student_import_task
        else:
            rows, options = self._assert_old_file(filename, content), {}
            task = import_students_task

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=IMPORT_JOB,
            payload={
                "filename": filename,
                IMPORT_FILE_KEY: base64.b64encode(content).decode(),
                **options,
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=task)
        record_audit(
            request,
            "import",
            job,
            after={
                "job_id": str(job.pk),
                "mode": form.validated_data["mode"],
                "rows": rows,
                **options,
            },
        )
        return ActionResponse.accepted(str(job.pk), message="Import queued.")

    def _check_options(
        self, form: dict[str, Any], filename: str, content: bytes
    ) -> tuple[int, dict[str, str]]:
        try:
            rows = read_file(filename=filename, data=content)
        except ImportFileError as refusal:
            raise DomainRuleViolation({"file": str(refusal)}) from refusal
        date_format = form["date_format"]
        if new := count_new_students(rows, date_format=date_format):
            assert_room(self.request.tenant.pk, "students", adding=new)
        return len(rows), {
            "academic_session_id": str(form["academic_session"].pk),
            "date_format": str(date_format),
        }

    def _assert_old_file(self, filename: str, content: bytes) -> int:
        """The older student-only file. It would drop the new file's guardians without a word."""
        try:
            rows = parse_rows(filename=filename, data=content, sheet_name=SHEET_NAME)
        except ImportFileError:
            return 0  # The job reports why.
        if rows and GUARDIAN_PHONE in rows[0]:
            raise DomainRuleViolation({"file": CHECK_ONLY_FOR_NOW})
        if rows:
            assert_room(self.request.tenant.pk, "students", adding=len(rows))
        return len(rows)

    @extend_schema(
        summary="Download the student import template",
        responses={(200, XLSX_MIME_TYPE): OpenApiTypes.BINARY},
    )
    def template(self, request: Request) -> HttpResponse:
        """An .xlsx with the school's own campuses, classes and sections to pick from."""
        response = HttpResponse(build_template(request.user), content_type=XLSX_MIME_TYPE)
        response["Content-Disposition"] = f'attachment; filename="{TEMPLATE_FILENAME}"'
        return response
