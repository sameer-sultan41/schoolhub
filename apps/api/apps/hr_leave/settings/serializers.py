"""Serializers for `/hr-settings`."""

from __future__ import annotations

from rest_framework import serializers

from apps.attendance.models import LeaveType
from apps.hr_leave.leave_policies.chain import validate_chain
from apps.hr_leave.leave_types.services import STAFF_APPLIES_TO
from apps.hr_leave.settings import services


class LeaveYearSerializer(serializers.Serializer):
    basis = serializers.ChoiceField(choices=services.LEAVE_YEAR_BASES)
    start_month = serializers.IntegerField(min_value=1, max_value=12)


class LeaveYearUpdateSerializer(serializers.Serializer):
    basis = serializers.ChoiceField(choices=services.LEAVE_YEAR_BASES, required=False)
    start_month = serializers.IntegerField(min_value=1, max_value=12, required=False)


class ChainStepSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=services.StepKind.choices)
    role_id = serializers.UUIDField(required=False)


class AnomalyRulesSerializer(serializers.Serializer):
    """AI-HRL-01's rules: the sick types, and overrides of its named default thresholds
    (`analytics/anomalies.py`). A key left unset keeps the default."""

    sick_leave_type_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    adjacent_weekend_min_days = serializers.IntegerField(
        required=False, min_value=services.WEEKEND_MIN_DAYS_MIN
    )
    adjacent_weekend_min_share = serializers.FloatField(
        required=False,
        min_value=services.WEEKEND_MIN_SHARE_MIN,
        max_value=services.WEEKEND_MIN_SHARE_MAX,
    )
    pre_holiday_min_starts = serializers.IntegerField(
        required=False, min_value=services.PRE_HOLIDAY_MIN_STARTS_MIN
    )
    pre_holiday_working_days = serializers.IntegerField(
        required=False,
        min_value=services.PRE_HOLIDAY_WORKING_DAYS_MIN,
        max_value=services.PRE_HOLIDAY_WORKING_DAYS_MAX,
    )
    lateness_min_marks = serializers.IntegerField(
        required=False, min_value=services.LATENESS_MIN_MARKS_MIN
    )
    lateness_sd_multiplier = serializers.FloatField(
        required=False,
        min_value=services.LATENESS_SD_MIN,
        max_value=services.LATENESS_SD_MAX,
    )
    lateness_min_peers = serializers.IntegerField(
        required=False, min_value=services.LATENESS_MIN_PEERS_MIN
    )


class AnomalyRulesWriteSerializer(AnomalyRulesSerializer):
    def validate_sick_leave_type_ids(self, value: list) -> list:
        # The scoped manager: another school's type id simply does not resolve. A student-only
        # type is refused too: the detector would read it as invalid and switch the rule off.
        found = set(
            LeaveType.objects.alive()
            .filter(pk__in=value, applies_to__in=STAFF_APPLIES_TO)
            .values_list("pk", flat=True)
        )
        missing = [str(pk) for pk in value if pk not in found]
        if missing:
            raise serializers.ValidationError(
                f"Not a staff leave type of this school: {', '.join(missing)}."
            )
        return value


class HrSettingsSerializer(serializers.Serializer):
    """`GET /hr-settings`: the effective values, defaults applied."""

    leave_year = LeaveYearSerializer(read_only=True)
    default_leave_approval_chain = ChainStepSerializer(many=True, read_only=True)
    escalation_days = serializers.IntegerField(read_only=True)
    coverage_min_ratio = serializers.FloatField(read_only=True)
    anomaly_rules = AnomalyRulesSerializer(read_only=True)
    leave_year_locked = serializers.BooleanField(
        read_only=True, help_text="True once any balance exists: the leave year rule is fixed."
    )


class HrSettingsUpdateSerializer(serializers.Serializer):
    """`PATCH /hr-settings`: any subset of the keys.

    A null chain clears the school default, so policies without a chain fall back to
    "any approver". Bounds: a chain of 1-5 steps, an escalation after at least one day, a
    coverage ratio above 0 and at most 1.
    """

    leave_year = LeaveYearUpdateSerializer(required=False)
    default_leave_approval_chain = ChainStepSerializer(
        many=True,
        required=False,
        allow_null=True,
        min_length=services.MIN_CHAIN_STEPS,
        max_length=services.MAX_CHAIN_STEPS,
    )
    escalation_days = serializers.IntegerField(required=False, min_value=1)
    coverage_min_ratio = serializers.FloatField(required=False, min_value=0, max_value=1)
    anomaly_rules = AnomalyRulesWriteSerializer(required=False)

    def validate_default_leave_approval_chain(self, value: list | None) -> list | None:
        # The one chain validator: shared with the policy serializer.
        return None if value is None else validate_chain(value)

    def validate_coverage_min_ratio(self, value: float) -> float:
        if value <= 0:
            raise serializers.ValidationError("Must be greater than 0.")
        return value
