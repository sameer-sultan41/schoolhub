"""`/reports/{key}:export` and `/report-exports/{job_id}:download` (module doc §16).

`reports.report.export` opens both; `core.reports.access` then checks the report's own modules
and source keys, here, in the job and again at the download.
"""

from __future__ import annotations

import uuid
from typing import TYPE_CHECKING

from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework.exceptions import NotFound
from rest_framework.response import Response

from apps.reporting_analytics.catalog.engine import parse_config
from apps.reporting_analytics.catalog.viewset import ReportCatalogView
from apps.reporting_analytics.exports import services
from apps.reporting_analytics.exports.serializers import CatalogExportSerializer
from core.api.exceptions import Conflict
from core.api.viewsets import ActionResponse
from core.audit.services import record_audit
from core.files.models import File
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file
from core.idempotency.services import (
    IDEMPOTENCY_HEADER,
    replay_or_execute,
    require_idempotency_key,
)
from core.jobs.models import BackgroundJob, JobStatus
from core.reports.access import EXPORT_KEY

if TYPE_CHECKING:
    from rest_framework.request import Request

OPTIONAL_IDEMPOTENCY_KEY = OpenApiParameter(
    name=IDEMPOTENCY_HEADER,
    type=str,
    location=OpenApiParameter.HEADER,
    required=False,
    description=(
        "A retry with the same key and body within 24 hours returns the first job. The same key "
        "with another report or body is refused with 422."
    ),
)


class ReportExportView(ReportCatalogView):
    required_permission = EXPORT_KEY

    @extend_schema(
        operation_id="reports_catalog_export",
        summary="Export a report as CSV, Excel or PDF",
        parameters=[OPTIONAL_IDEMPOTENCY_KEY],
        request=CatalogExportSerializer,
        responses={
            202: OpenApiResponse(description="A job resource; poll GET /jobs/{id}."),
            429: OpenApiResponse(
                description="too_many_exports: you or your school have too many being made."
            ),
        },
    )
    def post(self, request: Request, key: str) -> Response:
        """Queue a file of every row the caller may export, for the dates the period has today."""
        definition = self.report_for(request, key, mode="export")
        body = CatalogExportSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        def queue() -> Response:
            job = services.queue_export(
                definition=definition,
                user=request.user,
                tenant=request.tenant,
                config=parse_config(
                    definition, body.validated_data, user=request.user, mode="export"
                ),
                fmt=body.validated_data["format"],
                on=request.tenant.local_date(),
            )
            record_audit(request, "export", job, after=services.audit_details(job))
            return ActionResponse.accepted(str(job.pk), message="Report export queued.")

        repeatable = request.headers.get(IDEMPOTENCY_HEADER)
        # Before the key is looked up, or two requests at once with one key both find it unused.
        services.lock_exports(request.tenant.pk)
        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=require_idempotency_key(request) if repeatable else None,
            # Per person, so nobody is answered with a colleague's job.
            endpoint=f"reports:export:{request.user.pk}",
            request_data={"report": key, "body": request.data},
            execute=queue,
        )


class ReportExportDownloadView(ReportCatalogView):
    required_permission = EXPORT_KEY

    @extend_schema(
        operation_id="report_exports_download",
        summary="Get a download link for your finished report export",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            404: OpenApiResponse(description="Not an export of yours, or its file is gone."),
            409: OpenApiResponse(description="conflict: the job has not succeeded."),
        },
    )
    def post(self, request: Request, job_id: uuid.UUID) -> Response:
        """Only for the person who asked, while they may still export the report."""
        job = BackgroundJob.objects.filter(
            pk=job_id, created_by=request.user.pk, job_type=services.EXPORT_JOB
        ).first()
        if job is None:
            raise NotFound("You have no report export with this id.")
        self.report_for(request, job.payload["report"], mode="export")
        if job.status != JobStatus.SUCCEEDED:
            raise Conflict("This export has no file to download.")
        file = servable_file(File.objects.alive().filter(pk=job.result["result_file_id"]).first())
        if file is None:
            raise NotFound("The file of this export is no longer available.")
        details = services.audit_details(job) | {"file_id": str(file.pk)}
        record_audit(request, "export_download", job, after=details)
        response = ActionResponse.ok({"download_url": get_download_url(file)})
        # The link works for whoever holds it.
        response["Cache-Control"] = "no-store"
        return response
