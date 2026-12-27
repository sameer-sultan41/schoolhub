"""`GET /api/v1/hr-reports/{kind}` and `POST /api/v1/hr-reports/{kind}:export` (hr-leave.md §13).

One route per verb with the report's `kind` in the path, as attendance's report does with a
query `kind`: the six reports differ in their rows, not their shape.

- **Read** under `hr.report.view`. Small results come back inline; over
  `SYNCHRONOUS_ROW_LIMIT` rows the read answers 202 and a CSV job under the same view key,
  so the file holds what the read would have shown (api-architecture.md §2.7).
- **Export** under `hr.report.export`: a 202 and a job, in `format`. A staff-history
  subject the caller cannot read is a 404 before any job (`builders.history_subject`).

Record scope is applied by `builders.build_rows`, which the export job calls too, so an
export can never cover more staff than its requester could read inline.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.http import Http404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    PolymorphicProxySerializer,
    extend_schema,
)
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.hr_leave.reports import builders
from apps.hr_leave.reports.serializers import (
    REPORT_ROW_SERIALIZERS,
    HrReportExportSerializer,
    HrReportQuerySerializer,
)
from apps.hr_leave.tasks import export_hr_report_task
from apps.hr_leave.uploads import REPORT_EXPORT as REPORT_FILE
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
from core.jobs.downloads import JobFileDownloadViewSet
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import route_permission

if TYPE_CHECKING:
    from rest_framework.request import Request

    from core.rbac.permissions import AnyOf

REPORT_VIEW = "hr.report.view"
REPORT_EXPORT = "hr.report.export"
JOB_TYPE = "hr-leave.report-export"

KIND_PARAMETER = OpenApiParameter(
    "kind", OpenApiTypes.STR, OpenApiParameter.PATH, enum=list(builders.KINDS)
)
JOB_RESPONSE = OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")


def known_kind(kind: str) -> str:
    if kind not in builders.KINDS:
        raise Http404
    return kind


def queue_export(
    request: Request,
    kind: str,
    filters: builders.ReportFilters,
    *,
    fmt: str,
    permission: str | AnyOf,
    reason: str,
) -> Response:
    """Queue the export job with the filters the read used, under `permission`."""
    job = create_job(
        tenant_id=request.tenant.pk,
        job_type=JOB_TYPE,
        payload={
            "kind": kind,
            "filters": filters.as_payload(),
            "format": fmt,
            # The requester, so the job rebuilds the same record scope...
            "requested_by": str(request.user.pk),
            # ...under the key this request was admitted on (core/exports/scope.py).
            SCOPE_PERMISSION: scope_permission_payload(permission),
        },
        actor_id=request.user.pk,
    )
    enqueue_job(job=job, task=export_hr_report_task)
    record_audit(request, "export", job)
    return ActionResponse.accepted(str(job.pk), message=f"Report queued: {reason}.")


class HrReportView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags.
    required_feature = FEATURE
    required_permission = REPORT_VIEW

    @extend_schema(
        summary="Run an HR report",
        parameters=[KIND_PARAMETER, HrReportQuerySerializer],
        responses={
            200: OpenApiResponse(
                response=PolymorphicProxySerializer(
                    component_name="HrReportRow",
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
        """One §13 report's rows, covering only the staff the caller reaches under this key."""
        kind = known_kind(kind)
        query = HrReportQuerySerializer(data=request.query_params, context={"kind": kind})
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
            return queue_export(
                request,
                kind,
                filters,
                fmt="csv",
                permission=permission,
                reason="too many rows to return inline",
            )
        # PolymorphicProxySerializer documents the rows; this dict serializes them (ADR-0022).
        typed = REPORT_ROW_SERIALIZERS[kind]([{**row, "kind": kind} for row in rows], many=True)
        return Response({"data": typed.data, "meta": {"kind": kind, "row_count": len(rows)}})


class HrReportExportView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    parser_classes = [JSONParser]
    required_feature = FEATURE
    required_permission = REPORT_EXPORT

    @extend_schema(
        summary="Export an HR report as CSV, XLSX or PDF",
        parameters=[KIND_PARAMETER],
        request=HrReportExportSerializer,
        responses={202: JOB_RESPONSE},
    )
    def post(self, request: Request, kind: str) -> Response:
        """Always a job, however small: §4 keys export separately from reading."""
        kind = known_kind(kind)
        body = HrReportExportSerializer(data=request.data, context={"kind": kind})
        body.is_valid(raise_exception=True)
        filters = body.filters()
        permission = route_permission(request, self)
        if kind == builders.STAFF_HISTORY:
            # Unknown, other-school or out-of-scope subject: 404 now, as the read answers,
            # not a 202 for a job that would only fail. The task still fails closed.
            builders.history_subject(
                staff=builders.scoped_staff(
                    filters=filters, user=request.user, permission=permission
                ),
                user=request.user,
                staff_id=filters.staff_id,
            )
        return queue_export(
            request,
            kind,
            filters,
            fmt=body.validated_data["format"],
            permission=permission,
            reason="export requested",
        )


class HrReportDownloadViewSet(JobFileDownloadViewSet):
    """`POST /hr-report-exports/{job_id}:download`.

    Under the view key: a read too large to return inline queues the same job as an export.
    """

    permission_classes = STAFF_PERMISSIONS
    job_type = JOB_TYPE
    file_purpose = REPORT_FILE.key
    required_feature = FEATURE
    required_permission = REPORT_VIEW
    required_permission_map = {"download": REPORT_VIEW}
