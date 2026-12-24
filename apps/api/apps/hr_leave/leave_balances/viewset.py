"""`/leave-balances`: read, HR's manual `:adjust` and `:year-close` (hr-leave.md §16, decision 12).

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
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, viewsets

from apps.attendance.models import LeaveBalance
from apps.hr_leave.leave_balances import services
from apps.hr_leave.leave_balances.filters import LeaveBalanceFilterSet
from apps.hr_leave.leave_balances.serializers import (
    LeaveBalanceAdjustmentSerializer,
    LeaveBalanceAdjustSerializer,
    LeaveBalanceSerializer,
    YearCloseSerializer,
)
from apps.hr_leave.leave_year import leave_year_for
from apps.hr_leave.locks import staff_leave_lock
from apps.hr_leave.tasks import close_leave_year_task
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.api.exceptions import DomainRuleViolation
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import audit_trail, record_audit
from core.jobs.services import create_job, enqueue_job
from core.rbac.permissions import effective_permission_keys, scope_queryset

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.response import Response

VIEW_KEY = "hr.leave-balance.view"
UPDATE_KEY = "hr.leave-balance.update"
# The audit action of a manual change; `adjustments` reads the rows `adjust` writes.
ADJUST_ACTION = "adjust"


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
    required_permission_map = {
        "adjust": UPDATE_KEY,
        "adjustments": UPDATE_KEY,
        "year_close": UPDATE_KEY,
    }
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
                today=request.tenant.local_date(),
            )
            after = self.get_serializer(adjusted).data
        record_audit(
            request,
            ADJUST_ACTION,
            adjusted,
            before=before,
            after={**after, "reason": body.validated_data["reason"]},
        )
        return ActionResponse.ok(after, message="Balance adjusted.")

    @extend_schema(
        summary="A leave balance's manual adjustments, newest first",
        responses={200: LeaveBalanceAdjustmentSerializer(many=True)},
        filters=False,
    )
    def adjustments(self, request: Request, pk) -> Response:
        """The `:adjust` audit rows of one balance, found under the same scope as `:adjust`."""
        balance = get_object_or_404(self.get_queryset(), pk=pk)
        rows = audit_trail(tenant_id=request.tenant.pk, instance=balance, action=ADJUST_ACTION)
        page = self.paginate_queryset(rows)
        serializer = LeaveBalanceAdjustmentSerializer(
            page, many=True, context=self.get_serializer_context()
        )
        return self.get_paginated_response(serializer.data)

    @extend_schema(
        summary="Close a leave year, carrying unused leave into the next",
        request=YearCloseSerializer,
        responses={202: OpenApiResponse(description="A job resource; poll GET /jobs/{id}.")},
    )
    def year_close(self, request: Request) -> Response:
        """Queue the close of the leave year ending on `year_end` (decision 8).

        Always a job: it walks every balance of the year. It stops and tells HR when the next
        leave year has no session yet, and re-running it changes nothing.
        """
        body = YearCloseSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        year_end = body.validated_data["year_end"]
        year = leave_year_for(year_end)
        if year.end != year_end:
            raise DomainRuleViolation(
                {"year_end": f"{year_end.isoformat()} is not the last day of a leave year."}
            )
        if year.end >= request.tenant.local_date():
            raise DomainRuleViolation({"year_end": "That leave year has not ended yet."})

        job = create_job(
            tenant_id=request.tenant.pk,
            job_type="hr-leave.year-close",
            payload={"year_end": year_end.isoformat()},
            actor_id=request.user.pk,
        )
        enqueue_job(job=job, task=close_leave_year_task)
        record_audit(request, "year-close", job)
        return ActionResponse.accepted(str(job.pk), message="Year close queued.")
