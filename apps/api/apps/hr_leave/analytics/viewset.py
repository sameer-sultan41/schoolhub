"""`GET /api/v1/hr-anomalies` (AI-HRL-01), under `hr.report.view`.

Behind `ai.hr-anomalies` and the `ai.gateway` kill switch (403 `module_disabled` when either is
off). The rules run over the whole school, so a department's figures do not depend on who
asks; the result is then narrowed to the staff the caller's `hr.report.view` scope reaches
(`STAFF_SCOPE`, as the reports).
"""

from __future__ import annotations

import datetime
from typing import TYPE_CHECKING

from drf_spectacular.utils import extend_schema
from rest_framework.views import APIView

from apps.hr_leave.analytics import anomalies
from apps.hr_leave.analytics.serializers import HrAnomaliesQuerySerializer, HrAnomaliesSerializer
from apps.hr_leave.features import ANOMALIES_FEATURE
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from apps.staff_management.models import Staff
from apps.staff_management.services import STAFF_SCOPE
from core.ai.features import ai_feature_enabled
from core.api.exceptions import ModuleDisabled
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.rbac.permissions import scope_queryset

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response

REPORT_KEY = "hr.report.view"
DETECTOR_OFF = "Staff anomaly detection is not enabled for your school."


class HrAnomaliesView(TenantScopedViewSetMixin, APIView):
    """AI-HRL-01: staff whose leave or lateness follows a pattern worth HR's review.

    Statistical rules, no model call; advisory, never a decision. `rules` says which rules
    ran, and why one did not (no sick leave types configured).
    """

    permission_classes = STAFF_PERMISSIONS
    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags.
    required_feature = FEATURE
    required_permission = REPORT_KEY
    serializer_class = HrAnomaliesSerializer

    @extend_schema(
        summary="Staff leave and lateness anomalies for HR review (advisory)",
        parameters=[HrAnomaliesQuerySerializer],
        responses={200: HrAnomaliesSerializer},
    )
    def get(self, request: Request) -> Response:
        if not ai_feature_enabled(ANOMALIES_FEATURE, tenant_id=request.tenant.pk):
            raise ModuleDisabled(DETECTOR_OFF)
        query = HrAnomaliesQuerySerializer(data=request.query_params, context={"request": request})
        query.is_valid(raise_exception=True)
        as_of = query.validated_data.get("as_of") or request.tenant.local_date()
        window_days = query.validated_data["window_days"]

        config = anomalies.anomaly_config()
        found = anomalies.detect(as_of=as_of, window_days=window_days, config=config)

        staff = scope_queryset(
            Staff.objects.alive().filter(pk__in={anomaly.staff_id for anomaly in found}),
            request.user,
            permission=REPORT_KEY,
            **STAFF_SCOPE,
        )
        if campus := query.validated_data.get("campus"):
            staff = staff.filter(campus_id=campus)
        shown = {row.pk: row for row in staff}
        rows = [
            {
                "staff_id": anomaly.staff_id,
                "staff_name": shown[anomaly.staff_id].full_name,
                "employee_number": shown[anomaly.staff_id].employee_number,
                "rule": anomaly.rule,
                "evidence": anomaly.evidence,
            }
            for anomaly in found
            if anomaly.staff_id in shown
        ]
        rows.sort(key=lambda row: (row["staff_name"], row["rule"]))
        return ActionResponse.ok(
            HrAnomaliesSerializer(
                {
                    "as_of": as_of,
                    "window_start": as_of - datetime.timedelta(days=window_days - 1),
                    "window_days": window_days,
                    "rules": config.rule_states(),
                    "anomalies": rows,
                }
            ).data
        )
