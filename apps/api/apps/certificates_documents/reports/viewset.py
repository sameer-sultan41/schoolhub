"""`/certificate-reports/{report}`, its `:export` and the export's `:download` (module doc §13).

Each report has its own key, class and path, so a key opens only its own report. A read over
`SYNCHRONOUS_ROW_LIMIT` rows answers 202 with a CSV job, under the same key.
"""

from __future__ import annotations

import uuid
from typing import TYPE_CHECKING, ClassVar

from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework.exceptions import NotFound
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.serializers import Serializer
from rest_framework.views import APIView

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY
from apps.certificates_documents.registry.serializers import CertificateDownloadSerializer
from apps.certificates_documents.reports import builders, services
from apps.certificates_documents.reports.builders import EXPORT_KEY, REVOCATION_KEY, ReportFilters
from apps.certificates_documents.reports.serializers import (
    IssuanceExportSerializer,
    IssuanceQuerySerializer,
    IssuanceReportRowSerializer,
    PendingAgeingReportRowSerializer,
    RangeExportSerializer,
    RangeQuerySerializer,
    ReportExportSerializer,
    ReportQuerySerializer,
    RevocationReportRowSerializer,
    TemplateUsageReportRowSerializer,
)
from apps.certificates_documents.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.services import get_download_url

if TYPE_CHECKING:
    from rest_framework.request import Request

JOB_RESPONSE = OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")
NOT_READY = "This report has no file to download."


class ReportAPIView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    kind: ClassVar[str]

    def queue(self, request: Request, filters: ReportFilters, *, fmt: str, reason: str) -> Response:
        job = services.queue_export(
            tenant_id=request.tenant.pk,
            actor_id=request.user.pk,
            kind=self.kind,
            filters=filters,
            fmt=fmt,
        )
        record_audit(request, "export", job)
        return ActionResponse.accepted(str(job.pk), message=f"Report queued: {reason}.")


class ReportView(ReportAPIView):
    query_serializer: ClassVar[type[ReportQuerySerializer]]
    row_serializer: ClassVar[type[Serializer]]

    def get(self, request: Request) -> Response:
        query = self.query_serializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        filters = query.filters()
        # One row past the ceiling is enough to decide; the job builds the full file.
        rows = builders.build_rows(
            self.kind,
            filters=filters,
            user=request.user,
            tenant=request.tenant,
            limit=builders.SYNCHRONOUS_ROW_LIMIT + 1,
        )
        if len(rows) > builders.SYNCHRONOUS_ROW_LIMIT:
            reason = "it has too many rows to return inline"
            return self.queue(request, filters, fmt="csv", reason=reason)
        data = self.row_serializer(rows, many=True).data
        return Response({"data": data, "meta": {"row_count": len(rows)}})


class ReportExportView(ReportAPIView):
    parser_classes = [JSONParser]
    export_serializer: ClassVar[type[ReportExportSerializer]]

    def post(self, request: Request) -> Response:
        body = self.export_serializer(data=request.data)
        body.is_valid(raise_exception=True)
        fmt = body.validated_data["format"]
        return self.queue(request, body.filters(), fmt=fmt, reason="export requested")


class ReportDownloadView(ReportAPIView):
    def get(self, request: Request, job_id: uuid.UUID) -> Response:
        """Only the person who asked for an export gets its file, with the report's key and for 24
        hours after it was made."""
        file = services.exported_file(job_id, user_id=request.user.pk, kind=self.kind)
        if file is None:
            raise NotFound(NOT_READY)
        return ActionResponse.ok({"download_url": get_download_url(file)})


@extend_schema_view(
    get=extend_schema(
        summary="Read the issuance register",
        parameters=[IssuanceQuerySerializer],
        responses={200: IssuanceReportRowSerializer(many=True), 202: JOB_RESPONSE},
    )
)
class IssuanceReportView(ReportView):
    kind = builders.ISSUANCE
    required_permission = EXPORT_KEY
    query_serializer = IssuanceQuerySerializer
    row_serializer = IssuanceReportRowSerializer


@extend_schema_view(
    post=extend_schema(
        summary="Export the issuance register as CSV, Excel or PDF",
        request=IssuanceExportSerializer,
        responses={202: JOB_RESPONSE},
    )
)
class IssuanceReportExportView(ReportExportView):
    kind = builders.ISSUANCE
    required_permission_map = {"post": EXPORT_KEY}
    export_serializer = IssuanceExportSerializer


@extend_schema_view(
    get=extend_schema(
        summary="Get a download link for an export of the issuance register",
        responses=CertificateDownloadSerializer,
    )
)
class IssuanceReportDownloadView(ReportDownloadView):
    kind = builders.ISSUANCE
    required_permission = EXPORT_KEY


@extend_schema_view(
    get=extend_schema(
        summary="Read the pending approvals by age",
        responses={200: PendingAgeingReportRowSerializer(many=True), 202: JOB_RESPONSE},
    )
)
class PendingAgeingReportView(ReportView):
    kind = builders.PENDING_AGEING
    required_permission = APPROVE_KEY
    query_serializer = ReportQuerySerializer
    row_serializer = PendingAgeingReportRowSerializer


@extend_schema_view(
    post=extend_schema(
        summary="Export the pending approvals by age as CSV, Excel or PDF",
        request=ReportExportSerializer,
        responses={202: JOB_RESPONSE},
    )
)
class PendingAgeingReportExportView(ReportExportView):
    kind = builders.PENDING_AGEING
    required_permission_map = {"post": APPROVE_KEY}
    export_serializer = ReportExportSerializer


@extend_schema_view(
    get=extend_schema(
        summary="Get a download link for an export of the pending approvals by age",
        responses=CertificateDownloadSerializer,
    )
)
class PendingAgeingReportDownloadView(ReportDownloadView):
    kind = builders.PENDING_AGEING
    required_permission = APPROVE_KEY


@extend_schema_view(
    get=extend_schema(
        summary="Read the revocation log",
        parameters=[RangeQuerySerializer],
        responses={200: RevocationReportRowSerializer(many=True), 202: JOB_RESPONSE},
    )
)
class RevocationReportView(ReportView):
    kind = builders.REVOCATIONS
    required_permission = REVOCATION_KEY
    query_serializer = RangeQuerySerializer
    row_serializer = RevocationReportRowSerializer


@extend_schema_view(
    post=extend_schema(
        summary="Export the revocation log as CSV, Excel or PDF",
        request=RangeExportSerializer,
        responses={202: JOB_RESPONSE},
    )
)
class RevocationReportExportView(ReportExportView):
    kind = builders.REVOCATIONS
    required_permission_map = {"post": REVOCATION_KEY}
    export_serializer = RangeExportSerializer


@extend_schema_view(
    get=extend_schema(
        summary="Get a download link for an export of the revocation log",
        responses=CertificateDownloadSerializer,
    )
)
class RevocationReportDownloadView(ReportDownloadView):
    kind = builders.REVOCATIONS
    required_permission = REVOCATION_KEY


@extend_schema_view(
    get=extend_schema(
        summary="Read the template usage report",
        parameters=[RangeQuerySerializer],
        responses={200: TemplateUsageReportRowSerializer(many=True), 202: JOB_RESPONSE},
    )
)
class TemplateUsageReportView(ReportView):
    kind = builders.TEMPLATE_USAGE
    required_permission = EXPORT_KEY
    query_serializer = RangeQuerySerializer
    row_serializer = TemplateUsageReportRowSerializer


@extend_schema_view(
    post=extend_schema(
        summary="Export the template usage report as CSV, Excel or PDF",
        request=RangeExportSerializer,
        responses={202: JOB_RESPONSE},
    )
)
class TemplateUsageReportExportView(ReportExportView):
    kind = builders.TEMPLATE_USAGE
    required_permission_map = {"post": EXPORT_KEY}
    export_serializer = RangeExportSerializer


@extend_schema_view(
    get=extend_schema(
        summary="Get a download link for an export of the template usage report",
        responses=CertificateDownloadSerializer,
    )
)
class TemplateUsageReportDownloadView(ReportDownloadView):
    kind = builders.TEMPLATE_USAGE
    required_permission = EXPORT_KEY
