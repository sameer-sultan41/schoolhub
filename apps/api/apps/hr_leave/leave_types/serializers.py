"""`/leave-types` request/response shape (moved from attendance; writes are HR's)."""

from __future__ import annotations

from rest_framework import serializers

from apps.attendance.models import LeaveType
from apps.hr_leave.leave_types import services
from apps.school_organization.serializer_helpers import READ_ONLY_FIELDS, normalize_code


class LeaveTypeSerializer(serializers.ModelSerializer):
    class Meta:
        model = LeaveType
        fields = (
            "id",
            "name",
            "code",
            "applies_to",
            "is_paid",
            "requires_attachment",
            "max_consecutive_days",
            "is_active",
            "created_at",
            "updated_at",
        )
        read_only_fields = READ_ONLY_FIELDS
        extra_kwargs = {"max_consecutive_days": {"min_value": 1}}

    def validate_name(self, value: str) -> str:
        return value.strip()

    def validate_code(self, value: str) -> str:
        code = normalize_code(value)
        # `leave_types_unique_code` is partial (live rows), which DRF does not turn into a
        # field error; the constraint still stops a concurrent writer (409).
        clashes = LeaveType.objects.alive().filter(code=code)
        if self.instance is not None:
            clashes = clashes.exclude(pk=self.instance.pk)
        if clashes.exists():
            raise serializers.ValidationError(f"The code '{code}' is already used.")
        return code

    def validate_applies_to(self, value: str) -> str:
        if self.instance is not None:
            reason = services.assert_applies_to_change_allowed(self.instance, value)
            if reason:
                raise serializers.ValidationError(reason)
        return value
