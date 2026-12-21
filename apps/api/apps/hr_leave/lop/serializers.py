"""`GET /lop-summary`: the query and the row."""

from __future__ import annotations

from rest_framework import serializers

from apps.hr_leave.lop.services import MAX_LOP_RANGE_DAYS


class LopSummaryQuerySerializer(serializers.Serializer):
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    campus = serializers.UUIDField(required=False, help_text="Only staff of this campus.")

    def validate(self, attrs: dict) -> dict:
        start, end = attrs["start_date"], attrs["end_date"]
        if end < start:
            raise serializers.ValidationError({"end_date": "The range ends before it starts."})
        if (end - start).days + 1 > MAX_LOP_RANGE_DAYS:
            raise serializers.ValidationError(
                {"end_date": f"The range may span at most {MAX_LOP_RANGE_DAYS} days."}
            )
        return attrs


class LopRowSerializer(serializers.Serializer):
    staff_id = serializers.UUIDField()
    employee_number = serializers.CharField()
    full_name = serializers.CharField()
    unpaid_days = serializers.DecimalField(max_digits=5, decimal_places=1)
    request_ids = serializers.ListField(child=serializers.UUIDField())
