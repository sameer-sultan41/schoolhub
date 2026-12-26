"""`/inventory/reports/{kind}`: rows inline, or the same rows as an export job.

A view family per method, because a report and its export have their own path and key.
"""

from __future__ import annotations

import uuid
from typing import Any

from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.inventory_assets.dates import assert_not_future
from apps.inventory_assets.idempotency import OPTIONAL_IDEMPOTENCY_KEY, optional_request_key
from apps.inventory_assets.job_files import finished_job_file
from apps.inventory_assets.reports import services
from apps.inventory_assets.reports.filters import InventoryReportFilters
from apps.inventory_assets.reports.serializers import (
    ROW_SERIALIZERS,
    InventoryReportExportSerializer,
    InventoryReportQuerySerializer,
)
from apps.inventory_assets.tasks import export_report_task
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import DomainRuleViolation
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import route_permission

TITLES = {
    services.ASSET_REGISTER: "Asset register",
    services.STOCK_VALUATION: "Stock valuation on a date",
    services.STOCK_CONSUMPTION: "Stock consumption by department and item",
    services.PROCUREMENT: "Purchase orders by supplier and status",
    services.PROCUREMENT_SPEND: "Procurement spend by expense category",
    services.AUDIT_VARIANCE: "Stock audit variance",
    services.MAINTENANCE_COST: "Maintenance cost and time out of service by asset",
}


class InventoryReportBaseView(TenantScopedViewSetMixin, APIView):
    # The mixin is here for its `initial`, which binds the tenant after JWT auth.
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    kind: str = ""

    def report_filters(
        self, request: Request, query: InventoryReportQuerySerializer
    ) -> InventoryReportFilters:
        query.is_valid(raise_exception=True)
        filters = query.report_filters(timezone=request.tenant.timezone)
        if filters.as_of:
            assert_not_future(filters.as_of, tenant_id=request.tenant.pk, field="as_of")
        return filters


class InventoryReportView(InventoryReportBaseView):
    required_permission = services.VIEW_KEY

    def get(self, request: Request) -> Response:
        query = InventoryReportQuerySerializer(
            data=request.query_params, context={"kind": self.kind}
        )
        limit = services.INLINE_ROW_LIMIT
        rows = services.build_report_rows(
            kind=self.kind,
            filters=self.report_filters(request, query),
            user=request.user,
            permission=route_permission(request, self),
            # One more than the limit says it is passed without reading the rest.
            limit=limit + 1,
        )
        if len(rows) > limit:
            raise DomainRuleViolation(
                "This report is too large to return inline. Export it with the same filters.",
                meta={"row_limit": limit},
            )
        return Response(
            {
                "data": ROW_SERIALIZERS[self.kind](rows, many=True).data,
                "meta": {
                    "kind": self.kind,
                    "row_count": len(rows),
                    "totals": services.report_totals(self.kind, rows),
                },
            }
        )


class InventoryReportExportView(InventoryReportBaseView):
    required_permission = services.EXPORT_KEY

    def post(self, request: Request) -> Response:
        query = InventoryReportExportSerializer(data=request.data, context={"kind": self.kind})
        filters = self.report_filters(request, query)
        fmt = query.validated_data["format"]
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=services.EXPORT_JOB,
            payload={
                "kind": self.kind,
                "filters": filters.to_payload(),
                "format": fmt,
                "requested_by": str(request.user.pk),
                SCOPE_PERMISSION: scope_permission_payload(route_permission(request, self)),
            },
            actor_id=request.user.pk,
            idempotency_key=optional_request_key(request),
        )
        enqueue_job(job=job, task=export_report_task)
        record_audit(request, "export", job, after={"kind": self.kind, "format": fmt})
        return ActionResponse.accepted(str(job.pk), message="Report export queued.")


class InventoryReportExportFileView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = services.EXPORT_KEY

    @extend_schema(
        summary="Download a finished report export",
        responses={
            200: AttachmentDownloadSerializer,
            404: OpenApiResponse(description="Not a report export of yours, or not finished."),
        },
        operation_id="inventory_report_exports_file_retrieve",
    )
    def get(self, request: Request, job_id: uuid.UUID) -> Response:
        """`GET /inventory/report-exports/{job_id}/file` — only for the user who exported it."""
        found = finished_job_file(
            job_id=job_id, job_type=services.EXPORT_JOB, owner_id=request.user.pk
        )
        if found is None:
            raise NotFound("No finished report export of yours has this job.")
        record_audit(request, "export_download", found.job, after={"file_id": str(found.file.pk)})
        response = ActionResponse.ok({"download_url": get_download_url(found.file)})
        response["Cache-Control"] = "no-store"
        return response


def _report_view(kind: str) -> type[InventoryReportView]:
    report = services.REPORTS[kind]
    totals = ", ".join(report.money_columns)
    totals_note = f"{report.totals_note} " if report.totals_note else ""
    documented: Any = extend_schema_view(
        get=extend_schema(
            summary=TITLES[kind],
            description=_taken_filters(kind),
            parameters=[InventoryReportQuerySerializer],
            responses={
                200: OpenApiResponse(
                    response=ROW_SERIALIZERS[kind](many=True),
                    description=(
                        "The report's rows; `meta` carries `kind`, `row_count` and `totals`, the "
                        f"sums of {totals} as decimal strings. {totals_note}"
                        f"Over {services.INLINE_ROW_LIMIT} rows the response is a 422 carrying "
                        "`meta.row_limit`; export instead."
                    ),
                )
            },
            operation_id=f"inventory_reports_{_slug(kind)}_retrieve",
        )
    )
    return documented(type(f"{_camel(kind)}ReportView", (InventoryReportView,), {"kind": kind}))


def _export_view(kind: str) -> type[InventoryReportExportView]:
    documented: Any = extend_schema_view(
        post=extend_schema(
            summary=f"Export: {TITLES[kind]}",
            description=_taken_filters(kind),
            parameters=[OPTIONAL_IDEMPOTENCY_KEY],
            request=InventoryReportExportSerializer,
            responses={
                202: OpenApiResponse(description="A job resource; poll GET /jobs/{id}."),
                409: OpenApiResponse(description="The Idempotency-Key was used before."),
            },
            operation_id=f"inventory_reports_{_slug(kind)}_export",
        )
    )
    return documented(
        type(f"{_camel(kind)}ReportExportView", (InventoryReportExportView,), {"kind": kind})
    )


def _taken_filters(kind: str) -> str:
    taken = ", ".join(f"`{name}`" for name in sorted(services.REPORTS[kind].filters))
    return f"Takes {taken}; any other filter is refused."


def _slug(kind: str) -> str:
    return kind.replace("-", "_")


def _camel(kind: str) -> str:
    return kind.title().replace("-", "")


REPORT_VIEWS = {kind: _report_view(kind) for kind in services.REPORTS}
EXPORT_VIEWS = {kind: _export_view(kind) for kind in services.REPORTS}
