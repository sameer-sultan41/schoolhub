"""`/leave-policies`: quota, accrual, carry-forward and approval chain per leave type.

Configuration, so there is no record scope: every caller with a key sees the school's
policies. List and read take either leave-type or leave-policy create key (an HR configurer
holds both), writes take the policy keys.
"""

from __future__ import annotations

from apps.attendance.models import LeavePolicy
from apps.hr_leave.leave_policies.filters import LeavePolicyFilterSet
from apps.hr_leave.leave_policies.serializers import LeavePolicySerializer
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantModelViewSet
from core.rbac.permissions import AnyOf


class LeavePolicyViewSet(TenantModelViewSet):
    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags.
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = LeavePolicy.objects
    serializer_class = LeavePolicySerializer
    filterset_class = LeavePolicyFilterSet
    search_fields = ["name"]
    # A school has a handful of policies; a reader pages by position.
    pagination_class = PageNumberPagination
    ordering = ["-effective_from", "id"]
    ordering_fields = ["name", "effective_from", "created_at"]
    scope_campus_field = None
    required_permission = AnyOf("hr.leave-type.create", "hr.leave-policy.create")
    required_permission_map = {
        "create": "hr.leave-policy.create",
        "update": "hr.leave-policy.update",
        "partial_update": "hr.leave-policy.update",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        """Configuration has no owner, so record scope does not apply (see `LeaveTypeViewSet`)."""
        return self.queryset.alive().select_related("leave_type")
