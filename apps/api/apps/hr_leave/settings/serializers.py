"""Serializers for `/hr-settings`."""

from __future__ import annotations

from django.db.models import Q
from rest_framework import serializers

from apps.attendance.models import LeaveType
from apps.hr_leave.settings import services
from core.rbac.models import Role


class LeaveYearSerializer(serializers.Serializer):
    basis = serializers.ChoiceField(choices=services.LEAVE_YEAR_BASES)
    start_month = serializers.IntegerField(min_value=1, max_value=12)


class LeaveYearUpdateSerializer(serializers.Serializer):
    basis = serializers.ChoiceField(choices=services.LEAVE_YEAR_BASES, required=False)
    start_month = serializers.IntegerField(min_value=1, max_value=12, required=False)


class ChainStepSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=services.StepKind.choices)
    role_id = serializers.UUIDField(required=False)


class ChainStepWriteSerializer(ChainStepSerializer):
    """One step of an approval chain: a `role` step names a role, the other kinds do not."""

    def validate(self, attrs: dict) -> dict:
        is_role = attrs["kind"] == services.STEP_ROLE
        if is_role and "role_id" not in attrs:
            raise serializers.ValidationError({"role_id": "A role step needs a role."})
        if not is_role and "role_id" in attrs:
            raise serializers.ValidationError({"role_id": "Only a role step names a role."})
        if is_role and not self._role_exists(attrs["role_id"]):
            raise serializers.ValidationError({"role_id": "This role does not exist."})
        return attrs

    def _role_exists(self, role_id) -> bool:
        # A school's custom role or a platform default; never a platform or portal role.
        return Role.objects.filter(
            Q(tenant_id=self.context["tenant_id"]) | Q(tenant__isnull=True),
            pk=role_id,
            is_platform=False,
            is_restricted_principal=False,
        ).exists()


class AnomalyRulesSerializer(serializers.Serializer):
    sick_leave_type_ids = serializers.ListField(child=serializers.UUIDField(), required=False)


class AnomalyRulesWriteSerializer(AnomalyRulesSerializer):
    def validate_sick_leave_type_ids(self, value: list) -> list:
        # The scoped manager: another school's type id simply does not resolve.
        found = set(LeaveType.objects.alive().filter(pk__in=value).values_list("pk", flat=True))
        missing = [str(pk) for pk in value if pk not in found]
        if missing:
            raise serializers.ValidationError(f"Unknown leave type: {', '.join(missing)}.")
        return value


class HrSettingsSerializer(serializers.Serializer):
    """`GET /hr-settings`: the effective values, defaults applied."""

    leave_year = LeaveYearSerializer(read_only=True)
    default_leave_approval_chain = ChainStepSerializer(many=True, read_only=True)
    escalation_days = serializers.IntegerField(read_only=True)
    coverage_min_ratio = serializers.FloatField(read_only=True)
    anomaly_rules = AnomalyRulesSerializer(read_only=True)


class HrSettingsUpdateSerializer(serializers.Serializer):
    """`PATCH /hr-settings`: any subset of the keys.

    A null chain clears the school default, so policies without a chain fall back to
    "any approver". Bounds: a chain of 1-5 steps, an escalation after at least one day, a
    coverage ratio above 0 and at most 1.
    """

    leave_year = LeaveYearUpdateSerializer(required=False)
    default_leave_approval_chain = ChainStepWriteSerializer(
        many=True,
        required=False,
        allow_null=True,
        min_length=services.MIN_CHAIN_STEPS,
        max_length=services.MAX_CHAIN_STEPS,
    )
    escalation_days = serializers.IntegerField(required=False, min_value=1)
    coverage_min_ratio = serializers.FloatField(required=False, min_value=0, max_value=1)
    anomaly_rules = AnomalyRulesWriteSerializer(required=False)

    def validate_coverage_min_ratio(self, value: float) -> float:
        if value <= 0:
            raise serializers.ValidationError("Must be greater than 0.")
        return value
