"""`POST /api/v1/hr-reports/{kind}:summarize`: AI-HRL-03, a plain-language report summary.

**Not wrapped in `ATOMIC_REQUESTS`** (urls.py): the gateway calls the provider with no
transaction open and commits its audit row in its own, so a refusal still leaves its row
(`core.ai.service`). Every database read here therefore runs in an explicit tenant
transaction, because the tenant binding is a `SET LOCAL` and lasts only as long as the
transaction around it:

1. `initial` (authentication, the module flags, the permission key, the throttles) runs in
   one short transaction, so the role and flag reads see the tenant.
2. The report's rows are read in a `tenant_atomic`, through `builders.build_rows`, under
   `hr.report.view` **and** the route's `hr.report.summarize` (ADR-0031 decision 3): the
   summary covers only staff the caller may both read and summarise.
3. `ai.summarize` then runs with no transaction open.

Read-only advisory output, labelled `ai_generated` (ai-governance.md §2, §8). The `ai`
throttle sits on top of the defaults: it bounds how far concurrent calls can overshoot the
token budget (ADR-0035).
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.settings import api_settings
from rest_framework.views import APIView

from apps.hr_leave import ai
from apps.hr_leave.reports import builders
from apps.hr_leave.reports.serializers import (
    HrReportSummaryRequestSerializer,
    HrReportSummaryResponseSerializer,
)
from apps.hr_leave.reports.viewset import KIND_PARAMETER, REPORT_VIEW, _known
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import DomainRuleViolation
from core.api.throttling import AIRequestThrottle
from core.api.viewsets import TenantScopedViewSetMixin
from core.rbac.permissions import route_permission
from core.tenancy.context import tenant_atomic

if TYPE_CHECKING:
    from rest_framework.request import Request

REPORT_SUMMARIZE = "hr.report.summarize"


class HrReportSummaryView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    parser_classes = [JSONParser]
    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags; the
    # gateway checks `ai.hr-report-summary` and `ai.gateway` and records the refusal.
    required_feature = FEATURE
    required_permission = REPORT_SUMMARIZE
    throttle_classes = [*api_settings.DEFAULT_THROTTLE_CLASSES, AIRequestThrottle]

    def initial(self, request: Request, *args: object, **kwargs: object) -> None:
        with transaction.atomic():
            super().initial(request, *args, **kwargs)

    @extend_schema(
        summary="AI summary of an HR report",
        parameters=[KIND_PARAMETER],
        request=HrReportSummaryRequestSerializer,
        responses={200: HrReportSummaryResponseSerializer},
    )
    def post(self, request: Request, kind: str) -> Response:
        """A summary of one report, over the staff both `hr.report.view` and
        `hr.report.summarize` reach. Never `staff-history` (422 on `kind`)."""
        kind = _known(kind)
        if kind in ai.REFUSED_KINDS:
            raise DomainRuleViolation(
                {"kind": "A staff history is one person's file and is not summarised."}
            )
        body = HrReportSummaryRequestSerializer(data=request.data, context={"kind": kind})
        body.is_valid(raise_exception=True)
        filters = body.filters()
        tenant = request.tenant

        # Rows before the AI flag on purpose: `run_feature` checks the flag and writes the
        # `disabled` audit row, so checking it here first would leave no row.
        with tenant_atomic(tenant.pk):
            rows = builders.build_rows(
                kind,
                filters=filters,
                user=request.user,
                permission=REPORT_VIEW,
                also=route_permission(request, self),
            )
            # The serializer requires both dates for every kind but the refused one.
            start, end = builders._range(filters)
            facts = ai.summary_facts(kind, rows, start_date=start, end_date=end)

        result = ai.summarize(kind=kind, summary=facts, user=request.user, tenant=tenant)
        # Pre-shaped `{data, meta}`, as `HrReportView` returns it.
        return Response(
            {
                "data": {
                    "summary": result.summary,
                    "facts": result.facts,
                    "model": result.model,
                    "prompt_version": result.prompt_version,
                    "ai_request_id": str(result.ai_request_id),
                    "ai_generated": True,
                },
                "meta": {"budget_warning": result.budget_warning},
            }
        )
