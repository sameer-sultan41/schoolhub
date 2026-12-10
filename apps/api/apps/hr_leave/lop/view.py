"""`GET /api/v1/lop-summary?start_date=&end_date=&campus=` (hr-leave.md §16, decision 9).

Under `hr.report.view`, scoped by that key's role scope on the staff member's campus: a
campus-scoped HR user sees only their campus's staff, whatever `campus` they name.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from drf_spectacular.utils import extend_schema
from rest_framework.views import APIView

from apps.attendance.models import LeaveRequest
from apps.hr_leave.lop import services
from apps.hr_leave.lop.serializers import LopRowSerializer, LopSummaryQuerySerializer
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.rbac.permissions import scope_queryset

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response

REPORT_VIEW = "hr.report.view"


class LopSummaryView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags.
    required_feature = FEATURE
    required_permission = REPORT_VIEW

    @extend_schema(
        summary="Approved unpaid leave days per staff member in a date range (payroll input)",
        parameters=[LopSummaryQuerySerializer],
        responses={200: LopRowSerializer(many=True)},
    )
    def get(self, request: Request) -> Response:
        query = LopSummaryQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        params = query.validated_data
        requests = scope_queryset(
            LeaveRequest.objects.alive(),
            request.user,
            permission=REPORT_VIEW,
            campus_field="staff__campus_id",
        )
        rows = services.lop_summary(
            start_date=params["start_date"],
            end_date=params["end_date"],
            campus_id=params.get("campus"),
            requests=requests,
        )
        return ActionResponse.ok(LopRowSerializer(rows, many=True).data)
