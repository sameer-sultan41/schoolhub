"""`/staff-leave-requests`: submit, read, decide, cancel and HR's overrides (hr-leave.md §16).

Staff leave lives here, not at attendance's `/leave-requests`, which serves students
(decision 13). Role scope defaults to `all` for every role (ADR-0031), so it cannot say "own".
Every read and every action resolves its row through one visible set
(`services.visible_requests`, decision 12): the caller's own requests, the requests whose
current step they may decide now, and, for holders of `hr.leave-request.view`, that key's
scope on the staff member's campus. A row outside it is a 404. HR's overrides
(`:reassign`, `:decide-as-admin`, `:revoke`) also need `hr.leave-request.manage`'s scope to
reach the row.

The read key is `hr.leave-request.create`, which every staff role holds; never an `AnyOf`
with the `.view` key (L136). `:approve`, `:reject` and `:bulk-approve` take
`AnyOf(approve, create)`: a manager deciding a `reports_to` step holds no approve key, and
the step rule (`eligibility`) is the real check.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer
from rest_framework import mixins, viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from apps.attendance.models import DayPart, LeaveRequest, LeaveStatus
from apps.hr_leave.analytics import coverage
from apps.hr_leave.analytics.serializers import CoverageRiskSerializer
from apps.hr_leave.features import COVERAGE_RISK_FEATURE
from apps.hr_leave.leave_requests import services
from apps.hr_leave.leave_requests.eligibility import (
    APPROVE_KEY,
    alive_approvals,
    current_step,
    staff_step_eligibility,
    subject_of,
)
from apps.hr_leave.leave_requests.filters import StaffLeaveRequestFilterSet
from apps.hr_leave.leave_requests.serializers import (
    StaffLeaveAdminDecisionSerializer,
    StaffLeaveApprovalSerializer,
    StaffLeaveBulkApproveSerializer,
    StaffLeaveBulkOutcomeSerializer,
    StaffLeaveDecisionSerializer,
    StaffLeaveReassignSerializer,
    StaffLeaveRejectSerializer,
    StaffLeaveRequestCreateSerializer,
    StaffLeaveRequestDetailSerializer,
    StaffLeaveRequestSerializer,
    StaffLeaveRevokeSerializer,
)
from apps.hr_leave.leave_requests.services import CREATE_KEY, MANAGE_KEY, UPDATE_KEY
from apps.hr_leave.views import FEATURE, STAFF_PERMISSIONS
from core.ai.features import ai_feature_enabled
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.serializers import AttachmentDownloadSerializer
from core.rbac.permissions import AnyOf, effective_permission_keys, scope_queryset

if TYPE_CHECKING:
    import uuid

    from rest_framework.request import Request

DECIDE = AnyOf(APPROVE_KEY, CREATE_KEY)
MANAGE_ACTIONS = frozenset({"reassign", "decide_as_admin", "revoke"})


class StaffLeaveRequestViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Staff leave requests. A row is readable when it is the caller's own, when its current
    step is theirs to decide, or when `hr.leave-request.view`'s scope reaches the staff
    member's campus; any other id is a 404."""

    # Informational: `HrModulesEnabled` in STAFF_PERMISSIONS enforces both module flags.
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    queryset = LeaveRequest.objects
    serializer_class = StaffLeaveRequestSerializer
    filterset_class = StaffLeaveRequestFilterSet
    pagination_class = PageNumberPagination
    ordering = ["-start_date", "-created_at", "id"]
    ordering_fields = ["start_date", "created_at", "status"]
    scope_campus_field = "staff__campus_id"
    required_permission = CREATE_KEY
    required_permission_map = {
        "create": CREATE_KEY,
        "approve": DECIDE,
        "reject": DECIDE,
        "bulk_approve": DECIDE,
        "cancel": UPDATE_KEY,
        "reassign": MANAGE_KEY,
        "decide_as_admin": MANAGE_KEY,
        "revoke": MANAGE_KEY,
        "approvals": CREATE_KEY,
        "download_attachment": CREATE_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        """The visible set, narrowed by `hr.leave-request.manage`'s scope for HR's overrides."""
        user = self.request.user
        if not user.is_authenticated:
            return LeaveRequest.objects.none()
        pk = self.kwargs.get("pk")
        queryset = services.visible_requests(
            user, scope=self.scope_kwargs(), ids=None if pk is None else [pk]
        )
        if self.action in MANAGE_ACTIONS:
            queryset = scope_queryset(queryset, user, permission=MANAGE_KEY, **self.scope_kwargs())
        return self._served(queryset)

    @staticmethod
    def _served(queryset):
        return queryset.select_related("staff", "leave_type").prefetch_related(alive_approvals())

    def _reread(self, leave_request: LeaveRequest) -> LeaveRequest:
        """The row as the list serves it, unscoped: the caller just acted on it, and may no
        longer be able to decide it (the pointer moved on)."""
        return self._served(services.staff_requests()).get(pk=leave_request.pk)

    def _body(self, leave_request: LeaveRequest) -> dict:
        return self.get_serializer(self._reread(leave_request)).data

    @extend_schema(
        summary="A staff leave request, with its coverage warning for those who decide it",
        responses={200: StaffLeaveRequestDetailSerializer},
    )
    def retrieve(self, request: Request, pk) -> Response:
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        data = self.get_serializer(leave_request).data
        if self._shows_coverage(request, leave_request):
            risk = coverage.risk(request=leave_request)
            data["coverage_risk"] = None if risk is None else CoverageRiskSerializer(risk).data
        return ActionResponse.ok(data)

    def _shows_coverage(self, request: Request, leave_request: LeaveRequest) -> bool:
        """AI-HRL-02 is for the request's deciders and HR (decision 10): the flag is on, the
        caller is not the subject, and they may decide the current step or hold `.manage` for
        the row. HR never sees the warning on their own leave."""
        if not ai_feature_enabled(COVERAGE_RISK_FEATURE, tenant_id=request.tenant.pk):
            return False
        if subject_of(leave_request).user_id == request.user.pk:
            return False
        step = current_step(leave_request)
        if step is not None and staff_step_eligibility(step, leave_request, request.user.pk):
            return True
        return self.holds_key_for_row(request.user, MANAGE_KEY, leave_request)

    @extend_schema(
        summary="Submit a staff leave request, for oneself or (HR) on someone's behalf",
        request=StaffLeaveRequestCreateSerializer,
        responses={201: StaffLeaveRequestSerializer},
    )
    def create(self, request: Request) -> Response:
        body = StaffLeaveRequestCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        data = body.validated_data

        staff = data.get("staff_id")
        own = services.own_staff(request.user) if staff is None else None
        on_behalf = staff is not None and staff.user_id != request.user.pk
        if on_behalf:
            if MANAGE_KEY not in effective_permission_keys(request.user):
                raise PermissionDenied("Filing leave for someone else needs HR's permission.")
            services.assert_may_file_for(user=request.user, staff=staff)
        leave_request = services.submit_staff_leave(
            staff=own or staff,
            leave_type=data["leave_type_id"],
            start_date=data["start_date"],
            end_date=data["end_date"],
            day_part=data.get("day_part", DayPart.FULL),
            reason=data["reason"],
            attachment_file=data.get("attachment_file_id"),
            requesting_user=request.user,
            on_behalf=on_behalf,
            today=request.tenant.local_date(),
        )
        after = self._body(leave_request)
        record_audit(request, "create", leave_request, after=after)
        return Response({"data": after}, status=201)

    @extend_schema(
        summary="Approve the current step of a staff leave request",
        request=StaffLeaveDecisionSerializer,
        responses={200: StaffLeaveRequestSerializer},
    )
    def approve(self, request: Request, pk) -> Response:
        return self._decide(request, pk, approve=True)

    @extend_schema(
        summary="Reject a staff leave request at its current step",
        request=StaffLeaveRejectSerializer,
        responses={200: StaffLeaveRequestSerializer},
    )
    def reject(self, request: Request, pk) -> Response:
        return self._decide(request, pk, approve=False)

    def _decide(self, request: Request, pk, *, approve: bool) -> Response:
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        serializer = StaffLeaveDecisionSerializer if approve else StaffLeaveRejectSerializer
        body = serializer(data=request.data)
        body.is_valid(raise_exception=True)
        before = self.get_serializer(leave_request).data
        decided = services.decide_staff_leave(
            request=leave_request,
            approve=approve,
            actor_id=request.user.pk,
            note=body.validated_data.get("note"),
            today=request.tenant.local_date(),
            level=body.validated_data["level"],
        )
        after = self._body(decided)
        record_audit(
            request, "approve" if approve else "reject", decided, before=before, after=after
        )
        return ActionResponse.ok(after, message=f"Leave request {after['status']}.")

    @extend_schema(
        summary="HR decides the current step of a stuck staff leave request",
        request=StaffLeaveAdminDecisionSerializer,
        responses={200: StaffLeaveRequestSerializer},
    )
    def decide_as_admin(self, request: Request, pk) -> Response:
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        body = StaffLeaveAdminDecisionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        before = self.get_serializer(leave_request).data
        decided = services.decide_staff_leave(
            request=leave_request,
            approve=body.validated_data["approve"],
            actor_id=request.user.pk,
            note=body.validated_data["note"],
            today=request.tenant.local_date(),
            level=body.validated_data["level"],
            as_admin=True,
        )
        after = self._body(decided)
        record_audit(request, "decide-as-admin", decided, before=before, after=after)
        return ActionResponse.ok(after, message=f"Leave request {after['status']}.")

    @extend_schema(
        summary="Cancel a staff leave request before it starts (one's own, or HR)",
        request=None,
        responses={200: StaffLeaveRequestSerializer},
    )
    def cancel(self, request: Request, pk) -> Response:
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        own = subject_of(leave_request).user_id == request.user.pk
        if not own and not self.holds_key_for_row(request.user, MANAGE_KEY, leave_request):
            raise PermissionDenied("Only the requester or HR may cancel this request.")
        before = self.get_serializer(leave_request).data
        cancelled = services.cancel_staff_leave(
            request=leave_request, actor_id=request.user.pk, today=request.tenant.local_date()
        )
        after = self._body(cancelled)
        record_audit(request, "cancel", cancelled, before=before, after=after)
        return ActionResponse.ok(after, message="Leave request cancelled.")

    @extend_schema(
        summary="HR points the current step at another person",
        request=StaffLeaveReassignSerializer,
        responses={200: StaffLeaveRequestSerializer},
    )
    def reassign(self, request: Request, pk) -> Response:
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        body = StaffLeaveReassignSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        before = self.get_serializer(leave_request).data
        reassigned = services.reassign_step(
            request=leave_request,
            actor_id=request.user.pk,
            assignee_user_id=body.validated_data["assignee_user_id"],
            level=body.validated_data["level"],
        )
        after = self._body(reassigned)
        record_audit(
            request,
            "reassign",
            reassigned,
            before=before,
            after={**after, "reason": body.validated_data["reason"]},
        )
        return ActionResponse.ok(after, message="Step reassigned.")

    @extend_schema(
        summary="HR revokes a staff leave request, after its start too",
        request=StaffLeaveRevokeSerializer,
        responses={200: StaffLeaveRequestSerializer},
    )
    def revoke(self, request: Request, pk) -> Response:
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        body = StaffLeaveRevokeSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        reason = body.validated_data["reason"]
        revoked = services.revoke_staff_leave(
            request=leave_request,
            actor_id=request.user.pk,
            reason=reason,
            today=request.tenant.local_date(),
        )
        after = self._body(revoked.request)
        record_audit(
            request,
            "revoke",
            revoked.request,
            before={"status": revoked.previous_status},
            after={**after, "reason": reason.strip(), "withdrawn_rows": revoked.withdrawn_rows},
        )
        return ActionResponse.ok(after, message="Leave request revoked.")

    @extend_schema(
        summary="The approval steps of a staff leave request",
        responses={200: StaffLeaveApprovalSerializer(many=True)},
    )
    def approvals(self, request: Request, pk) -> Response:
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        steps = StaffLeaveApprovalSerializer(
            leave_request.approvals.all(), many=True, context=self.get_serializer_context()
        )
        return Response({"data": steps.data})

    @extend_schema(
        summary="A signed download URL for a staff leave request's attachment",
        responses={
            200: AttachmentDownloadSerializer,
            404: OpenApiResponse(
                description="Not a request the caller may read, or it has no ready attachment."
            ),
        },
    )
    def download_attachment(self, request: Request, pk) -> Response:
        """Found through the visible set, so a colleague's document is a 404. Not audited, as
        no download is."""
        leave_request = get_object_or_404(self.get_queryset(), pk=pk)
        url = services.staff_leave_attachment_download_url(leave_request)
        return ActionResponse.ok({"download_url": url})

    @extend_schema(
        summary="Approve the current step of up to 50 staff leave requests",
        request=StaffLeaveBulkApproveSerializer,
        responses={
            200: inline_serializer(
                "StaffLeaveBulkApproveResult",
                {"results": StaffLeaveBulkOutcomeSerializer(many=True)},
            )
        },
    )
    def bulk_approve(self, request: Request) -> Response:
        """Each item is decided on its own, in `staff_id` order, and reports its own outcome:
        an id outside the visible set is `not_found`, a refusal (a stale level too) is
        `refused` with its code. A repeated id keeps its first level."""
        body = StaffLeaveBulkApproveSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        levels: dict[uuid.UUID, int] = {}
        for item in body.validated_data["items"]:
            levels.setdefault(item["id"], item["level"])
        ids = list(levels)
        visible = services.visible_requests(request.user, scope=self.scope_kwargs(), ids=ids)
        found = list(visible.select_related("staff"))
        outcomes = {
            row["id"]: row
            for row in services.bulk_approve(
                requests=found,
                levels=levels,
                actor_id=request.user.pk,
                note=body.validated_data.get("note"),
                today=request.tenant.local_date(),
            )
        }
        note = body.validated_data.get("note")
        for leave_request in found:
            outcome = outcomes[leave_request.pk]["outcome"]
            if outcome in (LeaveStatus.APPROVED, LeaveStatus.PENDING):
                record_audit(
                    request,
                    "approve",
                    leave_request,
                    before={
                        "status": leave_request.status,
                        "current_approval_level": leave_request.current_approval_level,
                    },
                    after={"status": outcome, "note": note, "bulk": True},
                )
        results = [
            outcomes.get(pk) or {"id": pk, "outcome": "not_found", "code": None, "message": None}
            for pk in ids
        ]
        return ActionResponse.ok(
            {"results": StaffLeaveBulkOutcomeSerializer(results, many=True).data}
        )
