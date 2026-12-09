"""`/leave-balances` request and response shape."""

from __future__ import annotations

from decimal import Decimal

from rest_framework import serializers

from apps.attendance.models import LeaveBalance
from apps.hr_leave.leave_balances import services
from apps.hr_leave.leave_balances.accrual import STEP
from apps.school_organization.serializer_helpers import READ_ONLY_FIELDS

MAX_REASON_LENGTH = 500


class LeaveBalanceSerializer(serializers.ModelSerializer):
    staff_id = serializers.UUIDField(read_only=True)
    staff_name = serializers.CharField(source="staff.full_name", read_only=True)
    leave_type_id = serializers.UUIDField(read_only=True)
    leave_type_name = serializers.CharField(source="leave_type.name", read_only=True)
    leave_policy_id = serializers.UUIDField(read_only=True)
    available_days = serializers.SerializerMethodField()

    class Meta:
        model = LeaveBalance
        fields = (
            "id",
            "staff_id",
            "staff_name",
            "leave_type_id",
            "leave_type_name",
            "leave_policy_id",
            "period_start",
            "period_end",
            "entitled_days",
            "carried_forward_days",
            "adjustment_days",
            "used_days",
            "pending_days",
            "available_days",
            "created_at",
            "updated_at",
        )
        read_only_fields = READ_ONLY_FIELDS

    def get_available_days(self, balance: LeaveBalance) -> Decimal:
        return services.available_days(balance)


class LeaveBalanceAdjustSerializer(serializers.Serializer):
    """The body of `:adjust`: a signed change in half-day steps, and why."""

    delta = serializers.DecimalField(max_digits=5, decimal_places=1)
    reason = serializers.CharField(max_length=MAX_REASON_LENGTH)

    def validate_delta(self, value: Decimal) -> Decimal:
        if value == 0 or value % STEP:
            raise serializers.ValidationError("Use a non-zero number of whole or half days.")
        return value


class YearCloseSerializer(serializers.Serializer):
    """The body of `:year-close`: the last day of the leave year to close."""

    year_end = serializers.DateField()
