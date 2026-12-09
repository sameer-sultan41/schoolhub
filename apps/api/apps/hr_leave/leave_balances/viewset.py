"""`/leave-balances`: read, and HR's manual `:adjust` (hr-leave.md §16, decision 12).

Role scope defaults to `all` for every role (ADR-0031), so "staff see their own" cannot come
from it. The queryset is narrowed here instead:

- a caller holding `hr.leave-balance.update` is HR: scoped by that key's role scope, on the
  staff member's campus;
- every other caller sees only the balances of the staff record linked to their own user,
  whatever scope their role carries.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets

from apps.attendance.models import LeaveBalance
from apps.hr_leave.leave_balances import services
from apps.hr_leave.leave_balances.filters import LeaveBalanceFilterSet
from apps.hr_leave.leave_balances.serializers import (
    LeaveBalanceAdjustSerializer,
    LeaveBalanceSerializer,
)
from apps.hr_leave.locks import staff_leave_lock
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import effective_permission_keys, scope_queryset

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response

VIEW_KEY = "hr.leave-balance.view"
UPDATE_KEY = "hr.leave-balance.update"


class LeaveBalanceViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags.
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = LeaveBalance.objects
    serializer_class = LeaveBalanceSerializer
    filterset_class = LeaveBalanceFilterSet
    pagination_class = PageNumberPagination
    ordering = ["-period_start", "staff_id", "id"]
    ordering_fields = ["period_start", "created_at"]
    scope_campus_field = "staff__campus_id"
    # One read key: the repo's `AnyOf` contract keeps a read key out of an `AnyOf`. The update
    # key's wider reach is applied in `get_queryset`, and every default role holding it holds this.
    required_permission = VIEW_KEY
    required_permission_map = {"adjust": UPDATE_KEY}
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        """HR by the update key's scope, everyone else narrowed to their own staff record.

        Not the mixin's scoping, which reads the roles granting the view key: a view-only role
        at `all` would widen a campus-scoped HR user.
        """
        queryset = self.queryset.alive().select_related("staff", "leave_type")
        user = self.request.user
        if UPDATE_KEY not in effective_permission_keys(user):
            return queryset.filter(staff__user_id=user.pk)
        return scope_queryset(queryset, user, permission=UPDATE_KEY, **self.scope_kwargs())

    @extend_schema(
        summary="Adjust a leave balance by hand",
        request=LeaveBalanceAdjustSerializer,
        responses={200: LeaveBalanceSerializer},
    )
    def adjust(self, request: Request, pk) -> Response:
        target = get_object_or_404(self.get_queryset(), pk=pk)
        body = LeaveBalanceAdjustSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        with transaction.atomic():
            # Lock first so `before` is the row as the adjustment will find it.
            staff_leave_lock(target.staff_id)
            locked = self.get_queryset().select_for_update(of=("self",)).get(pk=target.pk)
            before = self.get_serializer(locked).data
            adjusted = services.adjust_balance(
                balance=locked,
                delta=body.validated_data["delta"],
                reason=body.validated_data["reason"],
                actor=request.user,
            )
            after = self.get_serializer(adjusted).data
        record_audit(
            request,
            "adjust",
            adjusted,
            before=before,
            after={**after, "reason": body.validated_data["reason"]},
        )
        return ActionResponse.ok(after, message="Balance adjusted.")
