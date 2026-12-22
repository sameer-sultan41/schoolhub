"""Shapes for the AI-HRL-01 and AI-HRL-02 detectors."""

from __future__ import annotations

from rest_framework import serializers

from apps.hr_leave.analytics.anomalies import DEFAULT_WINDOW_DAYS, AnomalyRule

MAX_WINDOW_DAYS = 366


class HrAnomaliesQuerySerializer(serializers.Serializer):
    as_of = serializers.DateField(required=False)
    window_days = serializers.IntegerField(
        required=False, min_value=1, max_value=MAX_WINDOW_DAYS, default=DEFAULT_WINDOW_DAYS
    )
    campus = serializers.UUIDField(required=False)

    def validate_as_of(self, value):
        """Not after the school's date; the view passes the request in the context."""
        if value > self.context["request"].tenant.local_date():
            raise serializers.ValidationError("Must not be in the future.")
        return value


class HrAnomalyRuleStateSerializer(serializers.Serializer):
    rule = serializers.ChoiceField(choices=AnomalyRule.choices)
    enabled = serializers.BooleanField()
    reason = serializers.CharField(allow_null=True)


class HrAnomalySerializer(serializers.Serializer):
    staff_id = serializers.UUIDField()
    staff_name = serializers.CharField()
    employee_number = serializers.CharField()
    rule = serializers.ChoiceField(choices=AnomalyRule.choices)
    evidence = serializers.DictField(help_text="The figures that tripped the rule.")


class HrAnomaliesSerializer(serializers.Serializer):
    """`GET /hr-anomalies`: advisory flags for HR review, never a decision."""

    as_of = serializers.DateField()
    window_start = serializers.DateField()
    window_days = serializers.IntegerField()
    rules = HrAnomalyRuleStateSerializer(many=True)
    anomalies = HrAnomalySerializer(many=True)


class CoverageRiskSerializer(serializers.Serializer):
    """AI-HRL-02, advisory: the request's worst working day for its department."""

    department_id = serializers.UUIDField()
    day = serializers.DateField()
    staff_total = serializers.IntegerField()
    away_if_approved = serializers.IntegerField()
    ratio = serializers.FloatField(help_text="Share of the department present that day.")
    below_threshold = serializers.BooleanField(
        help_text="True when `ratio` is under the school's coverage_min_ratio."
    )
