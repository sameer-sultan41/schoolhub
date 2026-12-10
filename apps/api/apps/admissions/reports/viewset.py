"""`GET/POST /reports/admissions-<kind>` — §13's six reports.

One view per kind, so each path documents its own row shape in the contract. `GET`
serves rows inline under `admissions.report.view`; `POST` to the same path queues an
export under `admissions.report.export` (as fees' `/reports/finance-summary` does). Both
build the rows with `services.build_report_rows` under the caller's record scope, so an
export never holds more than the requester could read inline.
"""

from __future__ import annotations

from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.admissions.reports import services
from apps.admissions.reports.serializers import (
    ROW_SERIALIZERS,
    AdmissionReportQuerySerializer,
    ReportMetaSerializer,
)
from apps.admissions.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import DomainRuleViolation
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.exports.scope import SCOPE_PERMISSION, scope_permission_payload
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import route_permission

EXPORT_JOB_TYPE = "admissions.report-export"


class AdmissionReportView(TenantScopedViewSetMixin, APIView):
    # The mixin is here for its `initial`, which binds the tenant after JWT auth.
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "admissions.report.view"
    required_permission_map = {"post": "admissions.report.export"}
    kind: str = ""

    def _query(self, data) -> AdmissionReportQuerySerializer:
        query = AdmissionReportQuerySerializer(data=data, context={"kind": self.kind})
        query.is_valid(raise_exception=True)
        return query

    def get(self, request: Request) -> Response:
        query = self._query(request.query_params)
        limit = services.SYNCHRONOUS_REPORT_ROW_LIMIT
        rows = services.build_report_rows(
            kind=self.kind,
            filters=query.report_filters(timezone=request.tenant.timezone),
            user=request.user,
            permission=route_permission(request, self),
            limit=limit + 1,
        )
        if len(rows) > limit:
            raise DomainRuleViolation(
                "This report is too large to return inline. POST the same "
                "parameters to receive it as an export job.",
                meta={"row_limit": limit},
            )
        # A pre-shaped envelope: the renderer passes `data` + `meta` through untouched.
        meta = ReportMetaSerializer({"kind": self.kind, "row_count": len(rows)})
        return Response(
            {"data": ROW_SERIALIZERS[self.kind](rows, many=True).data, "meta": meta.data}
        )

    def post(self, request: Request) -> Response:
        """Always a job, in `format` (CSV, XLSX or PDF). Audited: the register holds PII."""
        from apps.admissions.tasks import export_admissions_report_task

        query = self._query(request.data)
        filters = query.report_filters(timezone=request.tenant.timezone)
        job = create_job(
            tenant_id=request.tenant.pk,
            job_type=EXPORT_JOB_TYPE,
            payload={
                "kind": self.kind,
                "filters": filters.to_payload(),
                "format": query.validated_data["format"],
                # The requester and the key this request was admitted on, so the job
                # rebuilds the same record scope (core/exports/scope.py).
                "requested_by": str(request.user.pk),
                SCOPE_PERMISSION: scope_permission_payload(route_permission(request, self)),
            },
            actor_id=request.user.pk,
            idempotency_key=request.headers.get("Idempotency-Key"),
        )
        enqueue_job(job=job, task=export_admissions_report_task)
        record_audit(
            request,
            "export",
            job,
            after={"kind": self.kind, "format": query.validated_data["format"]},
        )
        return ActionResponse.accepted(str(job.pk), message="Report export queued.")


def _documented(kind: str, summary: str):
    """Each kind's own row shape and operation ids on the shared `get` and `post`."""
    operation = kind.replace("-", "_")
    return extend_schema_view(
        get=extend_schema(
            summary=summary,
            parameters=[AdmissionReportQuerySerializer],
            responses={
                200: OpenApiResponse(
                    response=ROW_SERIALIZERS[kind](many=True),
                    description=(
                        "The report's rows; `meta` carries `kind` and `row_count`. Over "
                        f"{services.SYNCHRONOUS_REPORT_ROW_LIMIT} rows the response is a 422 "
                        "carrying `meta.row_limit`; `POST` the same parameters for an export job."
                    ),
                )
            },
            operation_id=f"reports_admissions_{operation}_retrieve",
        ),
        post=extend_schema(
            summary=f"Export: {summary[0].lower()}{summary[1:]}",
            request=AdmissionReportQuerySerializer,
            responses={202: OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")},
            operation_id=f"reports_admissions_{operation}_export",
        ),
    )


@_documented(services.FUNNEL, "Admissions funnel with stage conversion rates")
class FunnelReportView(AdmissionReportView):
    kind = services.FUNNEL


@_documented(services.CAMPAIGN_PERFORMANCE, "Campaign volumes, conversion and seat fill")
class CampaignPerformanceReportView(AdmissionReportView):
    kind = services.CAMPAIGN_PERFORMANCE


@_documented(services.LEAD_PIPELINE, "Leads by owner and stage")
class LeadPipelineReportView(AdmissionReportView):
    kind = services.LEAD_PIPELINE


@_documented(services.APPLICATION_REGISTER, "Application status register")
class ApplicationRegisterReportView(AdmissionReportView):
    kind = services.APPLICATION_REGISTER


@_documented(services.INTERVIEW_OUTCOMES, "Interview outcomes per interviewer and day")
class InterviewOutcomesReportView(AdmissionReportView):
    kind = services.INTERVIEW_OUTCOMES


@_documented(services.WAITLIST, "Ordered waitlist with offer-lapse history")
class WaitlistReportView(AdmissionReportView):
    kind = services.WAITLIST


REPORT_VIEWS: dict[str, type[AdmissionReportView]] = {
    view.kind: view
    for view in (
        FunnelReportView,
        CampaignPerformanceReportView,
        LeadPipelineReportView,
        ApplicationRegisterReportView,
        InterviewOutcomesReportView,
        WaitlistReportView,
    )
}
