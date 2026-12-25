"""`GET /library-reports/{kind}` and `POST /library-reports/{kind}:export`.

One view class per report and verb, so each path documents its own filters, rows and totals.
"""

from __future__ import annotations

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    extend_schema,
    extend_schema_view,
    inline_serializer,
)
from rest_framework.parsers import JSONParser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.library.reports.definitions import (
    CIRCULATION,
    OVERDUE,
    STOCK_AUDIT,
    UTILIZATION,
    Report,
)
from apps.library.reports.serializers import (
    CirculationExportSerializer,
    CirculationQuerySerializer,
    LibraryReportMetaSerializer,
    OverdueExportSerializer,
    OverdueQuerySerializer,
    ReportQuerySerializer,
    StockAuditExportSerializer,
    StockAuditReportQuerySerializer,
    UtilizationExportSerializer,
    UtilizationQuerySerializer,
)
from apps.library.reports.services.scope import ReportScope
from apps.library.tasks import export_report_task
from apps.library.views import (
    FEATURE,
    FINE_REPORT_EXPORT,
    FINE_REPORT_VIEW,
    REPORT_EXPORT,
    REPORT_VIEW,
    STAFF_PERMISSIONS,
)
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import route_permission

PAGE_PARAMETERS = [
    OpenApiParameter("page", OpenApiTypes.INT),
    OpenApiParameter(
        "page_size", OpenApiTypes.INT, description=f"At most {PageNumberPagination.max_page_size}."
    ),
]


class _ReportView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    scope_campus_field = None  # serves no model; `ReportScope` narrows each table it reads
    required_feature = FEATURE
    report: Report
    query_serializer: type[ReportQuerySerializer]


class _ReadReportView(_ReportView):
    def get(self, request: Request) -> Response:
        """One page of rows, and totals over all of them. Both cover only copies the caller may
        read: their own campuses' and those every campus shares."""
        query = self.query_serializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        filters = query.filters(today=request.tenant.local_date())
        keys = (route_permission(request, self),)
        result = self.report.build(ReportScope(filters=filters, user=request.user, keys=keys))
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(result.rows, request, view=self)
        return paginator.get_paginated_response(
            {
                "rows": self.report.shown(page, filters),
                "totals": self.report.totals_serializer(result.totals).data,
            }
        )


class _ExportReportView(_ReportView):
    parser_classes = [JSONParser]

    def post(self, request: Request) -> Response:
        """Queue a file of every row the report shows for the same filters, without the totals.
        `POST /library-exports/{job_id}:download` gives its link."""
        query = self.query_serializer(data=request.data)
        query.is_valid(raise_exception=True)
        filters = query.filters(today=request.tenant.local_date()).as_payload()
        fmt = query.validated_data["format"]
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=self.report.export_job,
            payload={
                "kind": self.report.kind,
                "filters": filters,
                "format": fmt,
                SCOPE_PERMISSION: scope_permission_payload(route_permission(request, self)),
            },
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=export_report_task)
        record_audit(
            request,
            "export",
            job,
            after={"kind": self.report.kind, "filters": filters, "format": fmt},
        )
        return ActionResponse.accepted(str(job.pk), message="Export queued.")


def _documented_read(
    report: Report, query: type[ReportQuerySerializer], *, name: str, summary: str
):
    data = inline_serializer(
        name=f"{name}ReportData",
        fields={
            "rows": report.row_serializer(many=True),
            "totals": report.totals_serializer(
                help_text="Over every row the filters match, whatever page is shown."
            ),
        },
    )
    response = inline_serializer(
        name=f"{name}ReportResponse", fields={"data": data, "meta": LibraryReportMetaSerializer()}
    )
    return extend_schema_view(
        get=extend_schema(
            summary=summary, parameters=[query, *PAGE_PARAMETERS], responses={200: response}
        )
    )


def _documented_export(report: Report, body: type[ReportQuerySerializer]):
    return extend_schema_view(
        post=extend_schema(
            summary=f"Export as CSV or XLSX: {report.title}",
            request=body,
            responses={202: OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")},
        )
    )


@_documented_read(
    CIRCULATION,
    CirculationQuerySerializer,
    name="LibraryCirculation",
    summary="Books issued, returned and lost per month, by member type and class",
)
class CirculationReportView(_ReadReportView):
    report = CIRCULATION
    query_serializer = CirculationQuerySerializer
    required_permission = REPORT_VIEW


@_documented_export(CIRCULATION, CirculationExportSerializer)
class CirculationExportView(_ExportReportView):
    report = CIRCULATION
    query_serializer = CirculationExportSerializer
    required_permission = REPORT_EXPORT


@_documented_read(
    OVERDUE,
    OverdueQuerySerializer,
    name="LibraryOverdue",
    summary="Books out past their due date now, and library fines by status",
)
class OverdueReportView(_ReadReportView):
    report = OVERDUE
    query_serializer = OverdueQuerySerializer
    required_permission = FINE_REPORT_VIEW


@_documented_export(OVERDUE, OverdueExportSerializer)
class OverdueExportView(_ExportReportView):
    report = OVERDUE
    query_serializer = OverdueExportSerializer
    required_permission = FINE_REPORT_EXPORT


@_documented_read(
    UTILIZATION,
    UtilizationQuerySerializer,
    name="LibraryUtilization",
    summary="Most issued, least issued and idle titles, and loans per student",
)
class UtilizationReportView(_ReadReportView):
    report = UTILIZATION
    query_serializer = UtilizationQuerySerializer
    required_permission = REPORT_VIEW


@_documented_export(UTILIZATION, UtilizationExportSerializer)
class UtilizationExportView(_ExportReportView):
    report = UTILIZATION
    query_serializer = UtilizationExportSerializer
    required_permission = REPORT_EXPORT


@_documented_read(
    STOCK_AUDIT,
    StockAuditReportQuerySerializer,
    name="LibraryStockAudit",
    summary="The result of each closed stock audit, oldest first",
)
class StockAuditReportView(_ReadReportView):
    report = STOCK_AUDIT
    query_serializer = StockAuditReportQuerySerializer
    required_permission = REPORT_VIEW


@_documented_export(STOCK_AUDIT, StockAuditExportSerializer)
class StockAuditExportView(_ExportReportView):
    report = STOCK_AUDIT
    query_serializer = StockAuditExportSerializer
    required_permission = REPORT_EXPORT
