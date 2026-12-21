"""`/leave-policies`: quota, accrual, carry-forward and approval chain per leave type.

Configuration, so there is no record scope: every caller with a key sees the school's
policies. List and read take either leave-type or leave-policy create key (an HR configurer
holds both), writes take the policy keys.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from drf_spectacular.utils import extend_schema

from apps.attendance.models import LeavePolicy
from apps.hr_leave.leave_policies import chain
from apps.hr_leave.leave_policies.filters import LeavePolicyFilterSet
from apps.hr_leave.leave_policies.serializers import ApproverRoleSerializer, LeavePolicySerializer
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import TenantModelViewSet
from core.rbac.permissions import AnyOf

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response

CHAIN_WRITE_KEY = "hr.leave-policy.create"
# Every key that writes a chain (a policy's, or the school default in `/hr-settings`) lists
# the roles a chain may name.
CHAIN_EDITORS = AnyOf(
    CHAIN_WRITE_KEY, "hr.leave-policy.update", "hr.settings.update", "school.settings.update"
)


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
        "approver_roles": CHAIN_EDITORS,
        "create": CHAIN_WRITE_KEY,
        "update": "hr.leave-policy.update",
        "partial_update": "hr.leave-policy.update",
    }
    # `approver_roles` reads roles, not a policy row, so no policy read key applies to it.
    scope_read_exempt_actions = frozenset({"approver_roles"})
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        """Configuration has no owner, so record scope does not apply (see `LeaveTypeViewSet`)."""
        return self.queryset.alive().select_related("leave_type")

    @extend_schema(
        summary="The roles an approval chain's role step may name",
        responses={200: ApproverRoleSerializer(many=True)},
        filters=False,
    )
    def approver_roles(self, request: Request) -> Response:
        """Every role the chain validator accepts, by name, paged like every list."""
        page = self.paginate_queryset(chain.assignable_roles().order_by("name", "id"))
        return self.get_paginated_response(ApproverRoleSerializer(page, many=True).data)
