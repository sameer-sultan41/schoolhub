"""`/leave-balances` request and response shape."""

from __future__ import annotations

import uuid
from decimal import Decimal

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.attendance.models import LeaveBalance
from apps.hr_leave.leave_balances import services
from apps.hr_leave.leave_balances.accrual import STEP
from apps.school_organization.serializer_helpers import READ_ONLY_FIELDS
from core.api.serializers import UserNamesListSerializer, UserNamesModelSerializer
from core.audit.models import AuditLog

MAX_REASON_LENGTH = 500


class LeaveBalanceSerializer(serializers.ModelSerializer):
    staff_id = serializers.UUIDField(read_only=True)
    staff_name = serializers.CharField(source="staff.full_name", read_only=True)
    # The staff member's user, so a client can disable `:adjust` on the viewer's own balance.
    staff_user_id = serializers.UUIDField(source="staff.user_id", read_only=True, allow_null=True)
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
            "staff_user_id",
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


def _days(snapshot: object, field: str) -> Decimal | None:
    """One day count from an audit snapshot of the balance (a string there), or None."""
    value = snapshot.get(field) if isinstance(snapshot, dict) else None
    return Decimal(str(value)) if value is not None else None


class LeaveBalanceAdjustmentSerializer(UserNamesModelSerializer):
    """One `:adjust` of a balance, read from its audit row (before and after the change)."""

    actor_name = serializers.SerializerMethodField()
    delta = serializers.SerializerMethodField()
    reason = serializers.SerializerMethodField()
    adjustment_days_before = serializers.SerializerMethodField()
    adjustment_days_after = serializers.SerializerMethodField()
    entitled_days_before = serializers.SerializerMethodField()
    entitled_days_after = serializers.SerializerMethodField()

    class Meta:
        model = AuditLog
        list_serializer_class = UserNamesListSerializer
        fields = (
            "id",
            "created_at",
            "actor_id",
            "actor_name",
            "delta",
            "reason",
            "adjustment_days_before",
            "adjustment_days_after",
            "entitled_days_before",
            "entitled_days_after",
        )
        read_only_fields = fields

    def user_ids(self, instance: AuditLog) -> list[uuid.UUID | None]:
        return [instance.actor_id]

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_actor_name(self, row: AuditLog) -> str | None:
        return self.user_name(row.actor_id)

    @extend_schema_field(serializers.DecimalField(max_digits=5, decimal_places=1, allow_null=True))
    def get_delta(self, row: AuditLog) -> Decimal | None:
        before = _days(row.before, "adjustment_days")
        after = _days(row.after, "adjustment_days")
        return None if before is None or after is None else after - before

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_reason(self, row: AuditLog) -> str | None:
        return row.after.get("reason") if isinstance(row.after, dict) else None

    @extend_schema_field(serializers.DecimalField(max_digits=5, decimal_places=1, allow_null=True))
    def get_adjustment_days_before(self, row: AuditLog) -> Decimal | None:
        return _days(row.before, "adjustment_days")

    @extend_schema_field(serializers.DecimalField(max_digits=5, decimal_places=1, allow_null=True))
    def get_adjustment_days_after(self, row: AuditLog) -> Decimal | None:
        return _days(row.after, "adjustment_days")

    @extend_schema_field(serializers.DecimalField(max_digits=5, decimal_places=1, allow_null=True))
    def get_entitled_days_before(self, row: AuditLog) -> Decimal | None:
        return _days(row.before, "entitled_days")

    @extend_schema_field(serializers.DecimalField(max_digits=5, decimal_places=1, allow_null=True))
    def get_entitled_days_after(self, row: AuditLog) -> Decimal | None:
        return _days(row.after, "entitled_days")
