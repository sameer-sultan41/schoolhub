"""`/staff-leave-requests` request and response shapes (hr-leave.md §16).

`days_count`, `status`, the step pointer and the chain are read-only: §11 computes the days,
and the rest move only through the colon-actions.
"""

from __future__ import annotations

import uuid

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.attendance.models import (
    DayPart,
    LeaveApproval,
    LeaveRequest,
    LeaveStatus,
    LeaveType,
)
from apps.hr_leave.analytics.serializers import CoverageRiskSerializer
from apps.hr_leave.leave_requests.services import BULK_APPROVE_MAX, REASON_MAX_LENGTH
from apps.hr_leave.settings.services import StepKind
from apps.staff_management.models import Staff
from core.api.serializers import UserNamesListSerializer, UserNamesModelSerializer
from core.files.models import File


class StaffLeaveApprovalSerializer(UserNamesModelSerializer):
    """One step of the chain: its kind, who it is assigned to, and its decision."""

    step_kind = serializers.ChoiceField(choices=StepKind.choices, read_only=True, allow_null=True)
    approver_name = serializers.SerializerMethodField()
    assignee_name = serializers.SerializerMethodField()

    class Meta:
        model = LeaveApproval
        list_serializer_class = UserNamesListSerializer
        fields = (
            "id",
            "level",
            "step_kind",
            "assignee_role_id",
            "assignee_user_id",
            "assignee_name",
            "approver_id",
            "approver_name",
            "decision",
            "decided_at",
            "note",
        )
        read_only_fields = fields

    def user_ids(self, instance: LeaveApproval) -> list[uuid.UUID | None]:
        return [instance.approver_id, instance.assignee_user_id]

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_approver_name(self, step: LeaveApproval) -> str | None:
        return self.user_name(step.approver_id)

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_assignee_name(self, step: LeaveApproval) -> str | None:
        return self.user_name(step.assignee_user_id)


class StaffLeaveRequestSerializer(UserNamesModelSerializer):
    staff_id = serializers.UUIDField(read_only=True)
    staff_name = serializers.CharField(source="staff.full_name", read_only=True)
    employee_number = serializers.CharField(source="staff.employee_number", read_only=True)
    campus_id = serializers.UUIDField(source="staff.campus_id", read_only=True)
    subject_user_id = serializers.UUIDField(source="staff.user_id", read_only=True, allow_null=True)
    leave_type_id = serializers.UUIDField(read_only=True)
    leave_type_name = serializers.CharField(source="leave_type.name", read_only=True)
    leave_balance_id = serializers.UUIDField(read_only=True, allow_null=True)
    attachment_file_id = serializers.UUIDField(read_only=True, allow_null=True)
    submitted_by_name = serializers.SerializerMethodField()
    approvals = StaffLeaveApprovalSerializer(many=True, read_only=True)

    class Meta:
        model = LeaveRequest
        list_serializer_class = UserNamesListSerializer
        fields = (
            "id",
            "staff_id",
            "staff_name",
            "employee_number",
            "campus_id",
            "subject_user_id",
            "submitted_by",
            "submitted_by_name",
            "leave_type_id",
            "leave_type_name",
            "leave_balance_id",
            "start_date",
            "end_date",
            "day_part",
            "days_count",
            "reason",
            "attachment_file_id",
            "status",
            "current_approval_level",
            "decided_at",
            "approvals",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    def user_ids(self, instance: LeaveRequest) -> list[uuid.UUID | None]:
        # `.all()` reads the prefetched chain, so its names load with the request's.
        return [
            instance.submitted_by,
            *(
                user_id
                for step in instance.approvals.all()
                for user_id in (step.approver_id, step.assignee_user_id)
            ),
        ]

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_submitted_by_name(self, leave_request: LeaveRequest) -> str | None:
        return self.user_name(leave_request.submitted_by)


class StaffLeaveRequestDetailSerializer(StaffLeaveRequestSerializer):
    """`GET /staff-leave-requests/{id}`: the row, plus AI-HRL-02's advisory coverage warning.

    Describes the response only. `coverage_risk` is present when `ai.hr-coverage-risk` is on
    and the caller may decide the current step or holds `hr.leave-request.manage` for the row;
    null when nothing is measured (not pending, no department). Never read by an approval.
    """

    coverage_risk = CoverageRiskSerializer(required=False, allow_null=True)

    class Meta:
        model = LeaveRequest
        list_serializer_class = UserNamesListSerializer
        fields = [*StaffLeaveRequestSerializer.Meta.fields, "coverage_risk"]
        read_only_fields = StaffLeaveRequestSerializer.Meta.fields


@extend_schema_field(OpenApiTypes.UUID)
class _AliveRowField(serializers.PrimaryKeyRelatedField):
    """A live row of ``model`` in the caller's school. The queryset is built per request: the
    scoped manager filters by the tenant bound at call time (L138)."""

    def __init__(self, model, **kwargs) -> None:
        self.model = model
        super().__init__(**kwargs)

    def get_queryset(self):
        return self.model.objects.alive()


class StaffLeaveRequestCreateSerializer(serializers.Serializer):
    """The body of `POST /staff-leave-requests`.

    `staff_id` names someone else only when HR files on their behalf (needs
    `hr.leave-request.manage`); left out, or one's own, the request is for oneself.
    """

    staff_id = _AliveRowField(Staff, required=False, allow_null=True)
    leave_type_id = _AliveRowField(LeaveType)
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    day_part = serializers.ChoiceField(choices=DayPart.choices, default=DayPart.FULL)
    reason = serializers.CharField(max_length=1000)
    attachment_file_id = _AliveRowField(File, required=False, allow_null=True)


def _level_field() -> serializers.IntegerField:
    # The step the user saw (`current_approval_level`); a request that has moved on is a 409.
    return serializers.IntegerField(min_value=1)


class StaffLeaveDecisionSerializer(serializers.Serializer):
    """The body of `:approve`: the step level the user saw, and an optional note."""

    level = _level_field()
    note = serializers.CharField(max_length=REASON_MAX_LENGTH, required=False, allow_null=True)


class StaffLeaveRejectSerializer(serializers.Serializer):
    """The body of `:reject`: the step level, and a note saying why (required, never blank)."""

    level = _level_field()
    note = serializers.CharField(max_length=REASON_MAX_LENGTH)


class StaffLeaveAdminDecisionSerializer(serializers.Serializer):
    """The body of `:decide-as-admin`: the step level, the decision, and a note saying why."""

    level = _level_field()
    approve = serializers.BooleanField()
    note = serializers.CharField(max_length=REASON_MAX_LENGTH)


class StaffLeaveReassignSerializer(serializers.Serializer):
    level = _level_field()
    assignee_user_id = serializers.UUIDField()
    reason = serializers.CharField(max_length=REASON_MAX_LENGTH)


class StaffLeaveRevokeSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=REASON_MAX_LENGTH)


class StaffLeaveBulkApproveItemSerializer(serializers.Serializer):
    """One request to approve, with the step level the user saw."""

    id = serializers.UUIDField()
    level = _level_field()


class StaffLeaveBulkApproveSerializer(serializers.Serializer):
    # A `ListField`, so the schema keeps `minItems`/`maxItems`.
    items = serializers.ListField(
        child=StaffLeaveBulkApproveItemSerializer(), min_length=1, max_length=BULK_APPROVE_MAX
    )
    note = serializers.CharField(max_length=REASON_MAX_LENGTH, required=False, allow_null=True)


# A bulk item's outcome: the request's new status, or why it was not approved. Named in
# `ENUM_NAME_OVERRIDES` (`StaffLeaveBulkOutcomeEnum`), since `outcome` is a reused field name.
BULK_OUTCOMES = [
    (LeaveStatus.APPROVED.value, "approved"),
    (LeaveStatus.PENDING.value, "pending: moved to its next step"),
    ("refused", "refused"),
    ("not_found", "not found"),
    ("failed", "failed"),
]


class StaffLeaveBulkOutcomeSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    outcome = serializers.ChoiceField(choices=BULK_OUTCOMES)
    code = serializers.CharField(allow_null=True)
    message = serializers.CharField(allow_null=True)
