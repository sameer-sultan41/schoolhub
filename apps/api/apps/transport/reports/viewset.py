"""`GET /transport-reports/{kind}` and `POST /transport-reports/{kind}:export` (transport.md §13).

A small result comes back inline. Over `SYNCHRONOUS_ROW_LIMIT` rows the read answers 202 and a
CSV job under the same view key, so the file holds what the read would have shown.

The file is module-gated: only its requester gets it, from
`POST /transport-reports/exports/{job_id}:download` (ADR-0021).
"""

from __future__ import annotations

import uuid
from typing import TYPE_CHECKING

from django.http import Http404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    PolymorphicProxySerializer,
    extend_schema,
)
from rest_framework.exceptions import NotFound
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.transport.reports import builders
from apps.transport.reports.serializers import (
    REPORT_ROW_SERIALIZERS,
    TransportReportExportSerializer,
    TransportReportQuerySerializer,
)
from apps.transport.scope import REPORT_EXPORT, REPORT_VIEW
from apps.transport.tasks import export_transport_report_task
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import Conflict
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
from core.files.models import File
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import route_permission

if TYPE_CHECKING:
    from rest_framework.request import Request

    from core.rbac.permissions import AnyOf

JOB_TYPE = "transport.report-export"

KIND_PARAMETER = OpenApiParameter(
    "kind", OpenApiTypes.STR, OpenApiParameter.PATH, enum=list(builders.KINDS)
)
JOB_RESPONSE = OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")


def _known(kind: str) -> str:
    if kind not in builders.KINDS:
        raise Http404
    return kind


def _queue_export(
    request: Request,
    kind: str,
    filters: builders.ReportFilters,
    *,
    fmt: str,
    permission: str | AnyOf,
    reason: str,
) -> Response:
    job = create_job(
        tenant_id=request.tenant.pk,
        job_type=JOB_TYPE,
        payload={
            "kind": kind,
            "filters": filters.as_payload(),
            "format": fmt,
            # The job rebuilds this requester's scope, under the key this request was admitted on.
            "requested_by": str(request.user.pk),
            SCOPE_PERMISSION: scope_permission_payload(permission),
        },
        actor_id=request.user.pk,
    )
    enqueue_job(job=job, task=export_transport_report_task)
    record_audit(request, "export", job)
    return ActionResponse.accepted(str(job.pk), message=f"Report queued: {reason}.")


class TransportReportView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = REPORT_VIEW

    @extend_schema(
        summary="Run a transport report",
        parameters=[KIND_PARAMETER, TransportReportQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=PolymorphicProxySerializer(
                    component_name="TransportReportRow",
                    serializers=REPORT_ROW_SERIALIZERS,
                    resource_type_field_name="kind",
                    many=True,
                ),
                description=(
                    "The report's rows, each carrying the report's `kind`; `meta.kind` and "
                    "`meta.row_count`. Over the inline ceiling, a 202 and a CSV job instead."
                ),
            ),
            202: JOB_RESPONSE,
        },
    )
    def get(self, request: Request, kind: str) -> Response:
        kind = _known(kind)
        query = TransportReportQuerySerializer(data=request.query_params, context={"kind": kind})
        query.is_valid(raise_exception=True)
        filters = query.filters()
        permission = route_permission(request, self)
        # One row past the ceiling is enough to decide; the job builds the full file.
        rows = builders.build_rows(
            kind,
            filters=filters,
            user=request.user,
            permission=permission,
            limit=builders.SYNCHRONOUS_ROW_LIMIT + 1,
        )
        if len(rows) > builders.SYNCHRONOUS_ROW_LIMIT:
            return _queue_export(
                request,
                kind,
                filters,
                fmt="csv",
                permission=permission,
                reason="too many rows to return inline",
            )
        typed = REPORT_ROW_SERIALIZERS[kind]([{**row, "kind": kind} for row in rows], many=True)
        return Response({"data": typed.data, "meta": {"kind": kind, "row_count": len(rows)}})


class TransportReportExportView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    parser_classes = [JSONParser]
    required_feature = FEATURE
    required_permission = REPORT_EXPORT

    @extend_schema(
        summary="Export a transport report as CSV, XLSX or PDF",
        parameters=[KIND_PARAMETER],
        request=TransportReportExportSerializer,
        responses={202: JOB_RESPONSE},
    )
    def post(self, request: Request, kind: str) -> Response:
        """Always a job, however small."""
        kind = _known(kind)
        body = TransportReportExportSerializer(data=request.data, context={"kind": kind})
        body.is_valid(raise_exception=True)
        return _queue_export(
            request,
            kind,
            body.filters(),
            fmt=body.validated_data["format"],
            permission=route_permission(request, self),
            reason="export requested",
        )


class TransportReportDownloadView(TenantScopedViewSetMixin, APIView):
    """The requester's own export only: another one's may cover campuses this caller cannot read."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    # Not the export key: a read too long to show inline queues a job for a view-only holder.
    required_permission_map = {"post": REPORT_VIEW}

    @extend_schema(
        summary="A signed link to your finished report export",
        request=None,
        responses={
            200: AttachmentDownloadSerializer,
            409: OpenApiResponse(description="conflict: the export has not succeeded."),
        },
    )
    def post(self, request: Request, job_id: uuid.UUID) -> Response:
        job = BackgroundJob.objects.filter(
            tenant_id=request.tenant.pk,
            pk=job_id,
            job_type=JOB_TYPE,
            created_by=request.user.pk,
        ).first()
        if job is None:
            raise NotFound("Export not found.")
        if job.status != JobStatus.SUCCEEDED:
            raise Conflict("The export has not succeeded, so there is nothing to download.")
        file = servable_file(File.objects.alive().filter(pk=job.result["result_file_id"]).first())
        if file is None:
            raise NotFound("The export's file is not available.")
        record_audit(request, "export_download", job, after={"file_id": str(file.pk)})
        response = ActionResponse.ok({"download_url": get_download_url(file)})
        # The link is a bearer credential.
        response["Cache-Control"] = "no-store"
        return response
