"""`GET /transport-reports/{kind}` and `POST /transport-reports/{kind}:export` (transport.md §13).

A small result comes back inline. Over `SYNCHRONOUS_ROW_LIMIT` rows the read answers 202 and a
CSV job under the same view key, so the file holds what the read would have shown.

The file is module-gated: only its requester gets it, from
`POST /transport-reports/exports/{job_id}:download` (ADR-0021).

`/transport-reports/billing-reconciliation:bill-now` acts on that report: it bills one month's
riders whom no later invoice run would.
"""

from __future__ import annotations

import datetime
import uuid
from typing import TYPE_CHECKING

from django.http import Http404
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    PolymorphicProxySerializer,
    extend_schema,
)
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.school_organization.models import Campus
from apps.transport.reports import builders
from apps.transport.reports.bill_riders import assert_month_can_be_billed, riders_to_bill
from apps.transport.reports.serializers import (
    REPORT_ROW_SERIALIZERS,
    BillRidersSerializer,
    RidersToBillSerializer,
    TransportReportExportSerializer,
    TransportReportQuerySerializer,
)
from apps.transport.scope import INVOICE_CREATE, REPORT_EXPORT, REPORT_VIEW
from apps.transport.tasks import bill_riders_task, export_transport_report_task
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import Conflict
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
from core.files.models import File
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file
from core.idempotency.services import replay_or_execute, require_idempotency_key
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import create_job, enqueue_job
from core.rbac.impersonation import get_current_impersonation
from core.rbac.permissions import effective_permission_keys, route_permission

if TYPE_CHECKING:
    from rest_framework.request import Request

    from core.rbac.permissions import AnyOf

JOB_TYPE = "transport.report-export"
BILL_JOB_TYPE = "transport.bill-riders"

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


class BillRidersView(TenantScopedViewSetMixin, APIView):
    """Bill now for every rider of one month the reconciliation marks, in the caller's scope."""

    permission_classes = STAFF_PERMISSIONS
    parser_classes = [JSONParser]
    required_feature = FEATURE
    required_permission = INVOICE_CREATE

    def _asked(self, request: Request, data: object) -> tuple[datetime.date, uuid.UUID | None]:
        """The month and the campus. The riders come from the report, so its key is needed too."""
        if REPORT_VIEW not in effective_permission_keys(request.user):
            raise PermissionDenied()
        serializer = BillRidersSerializer(data=data)
        serializer.is_valid(raise_exception=True)
        campus_id = serializer.validated_data.get("campus")
        if campus_id is not None:
            get_object_or_404(Campus.objects, pk=campus_id)
        return serializer.validated_data["month"], campus_id

    @extend_schema(
        summary="Count the riders Bill now would bill for a month",
        parameters=[BillRidersSerializer],
        responses={200: RidersToBillSerializer},
    )
    def get(self, request: Request) -> Response:
        month, campus_id = self._asked(request, request.query_params)
        found = riders_to_bill(request.user, month=month, campus_id=campus_id)
        return ActionResponse.ok(
            RidersToBillSerializer(
                {
                    "riders": found.students,
                    "no_fee_structure": found.no_fee_structure,
                    "no_price": found.no_price,
                }
            ).data
        )

    @extend_schema(
        summary="Bill a month's riders now",
        request=BillRidersSerializer,
        responses={202: JOB_RESPONSE},
    )
    def post(self, request: Request) -> Response:
        """⚿ The job's result counts who was billed and who owed nothing, and names the refused."""
        key = require_idempotency_key(request)
        month, campus_id = self._asked(request, request.data)

        def execute() -> Response:
            assert_month_can_be_billed(month)
            asked = {
                "month": month.isoformat(),
                "campus_id": str(campus_id) if campus_id else None,
            }
            # From the token, never the body: the worker has no impersonation bound (ADR-0037).
            live = get_current_impersonation()
            job = create_job(
                tenant_id=request.tenant.pk,
                job_type=BILL_JOB_TYPE,
                payload={**asked, "impersonated_by": str(live.operator_id) if live else None},
                actor_id=request.user.pk,
                idempotency_key=key,
            )
            enqueue_job(job=job, task=bill_riders_task)
            record_audit(request, "create", job, after={"job_type": job.job_type, **asked})
            return ActionResponse.accepted(str(job.pk), message="Billing queued.")

        return replay_or_execute(
            tenant_id=request.tenant.pk,
            key=key,
            endpoint="transport-reports:bill-now",
            request_data=request.data,
            execute=execute,
        )
