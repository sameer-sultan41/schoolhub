"""`/leave-policies` request/response shape."""

from __future__ import annotations

from decimal import Decimal

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.attendance.models import LeavePolicy, LeaveType
from apps.hr_leave.leave_policies import chain, services
from apps.hr_leave.settings import services as settings_services
from apps.hr_leave.settings.serializers import ChainStepSerializer
from apps.school_organization.models import Campus, Department
from apps.school_organization.serializer_helpers import READ_ONLY_FIELDS
from apps.staff_management.models import Designation, StaffType
from core.rbac.models import Role

HALF_DAY = Decimal("0.5")
# Context key: the school's default chain, read once per response.
DEFAULT_CHAIN_KEY = "hr_default_chain"


class ApplicabilitySerializer(serializers.Serializer):
    """Who a policy covers. A key that is null or missing means "all" for that dimension."""

    campus_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_null=True, allow_empty=False
    )
    department_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_null=True, allow_empty=False
    )
    designation_ids = serializers.ListField(
        child=serializers.UUIDField(), required=False, allow_null=True, allow_empty=False
    )
    staff_types = serializers.ListField(
        child=serializers.ChoiceField(choices=StaffType.choices),
        required=False,
        allow_null=True,
        allow_empty=False,
    )

    def to_representation(self, instance) -> dict:
        # A dimension that is null or missing means "all"; it is not echoed as null.
        data = super().to_representation(instance)
        return {key: value for key, value in data.items() if value is not None}


def _known_ids(model, ids: list) -> set:
    # The scoped manager: another school's id simply does not resolve.
    return set(model.objects.alive().filter(pk__in=ids).values_list("pk", flat=True))


class _AliveLeaveTypeField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        # Built per request: the scoped manager filters by the tenant bound at call time, so a
        # queryset built at import would match nothing.
        return LeaveType.objects.alive()


class LeavePolicySerializer(serializers.ModelSerializer):
    leave_type_id = _AliveLeaveTypeField(source="leave_type")
    leave_type_name = serializers.CharField(source="leave_type.name", read_only=True)
    applicability = ApplicabilitySerializer(required=False, allow_null=True)
    approval_chain = ChainStepSerializer(many=True, required=False, allow_null=True)
    effective_approval_chain = serializers.SerializerMethodField()

    class Meta:
        model = LeavePolicy
        fields = (
            "id",
            "leave_type_id",
            "leave_type_name",
            "name",
            "annual_quota_days",
            "accrual_frequency",
            "carry_forward_max_days",
            "min_notice_days",
            "applicability",
            "effective_from",
            "effective_to",
            "approval_chain",
            "effective_approval_chain",
            "is_active",
            "created_at",
            "updated_at",
        )
        read_only_fields = READ_ONLY_FIELDS

    @extend_schema_field(ChainStepSerializer(many=True))
    def get_effective_approval_chain(self, policy: LeavePolicy) -> list[dict]:
        """The chain a request would run: the policy's own, else the school default."""
        if policy.approval_chain:
            return chain.effective_chain(policy)
        context = self.root.context
        if DEFAULT_CHAIN_KEY not in context:
            context[DEFAULT_CHAIN_KEY] = settings_services.hr_settings().default_chain
        return [dict(step) for step in context[DEFAULT_CHAIN_KEY]]

    def validate_leave_type_id(self, value: LeaveType) -> LeaveType:
        if self.instance is not None and value.pk != self.instance.leave_type_id:
            raise serializers.ValidationError("A policy's leave type cannot change.")
        if not value.allows_staff:
            raise serializers.ValidationError(
                f"'{value.name}' is a student-only leave type; a policy needs one staff can use."
            )
        return value

    def _half_days(self, value: Decimal) -> Decimal:
        if value < 0:
            raise serializers.ValidationError("Must not be negative.")
        if value % HALF_DAY:
            raise serializers.ValidationError("Use whole or half days.")
        return value

    def validate_annual_quota_days(self, value: Decimal) -> Decimal:
        return self._half_days(value)

    def validate_carry_forward_max_days(self, value: Decimal) -> Decimal:
        return self._half_days(value)

    def validate_applicability(self, value: dict | None) -> dict | None:
        if not value:
            return None
        chosen = {key: [str(item) for item in items] for key, items in value.items() if items}
        stored = (self.instance.applicability if self.instance else None) or {}
        for key, model in (
            ("campus_ids", Campus),
            ("department_ids", Department),
            ("designation_ids", Designation),
        ):
            if key in chosen:
                # An id the policy already names may outlive its record, so an unrelated edit
                # still saves; only a newly added id has to exist.
                known = {str(pk) for pk in _known_ids(model, chosen[key])}
                known |= {str(item) for item in stored.get(key) or []}
                missing = [item for item in chosen[key] if item not in known]
                if missing:
                    raise serializers.ValidationError(f"Unknown {key}: {', '.join(missing)}.")
        return chosen or None

    def validate_approval_chain(self, value: list | None) -> list | None:
        # Null clears the policy's own chain, so it follows the school default.
        return None if value is None else chain.validate_chain(value)

    def validate(self, attrs: dict) -> dict:
        current = self.instance
        start = attrs.get("effective_from", current.effective_from if current else None)
        end = attrs.get("effective_to", current.effective_to if current else None)
        if start and end and end < start:
            raise serializers.ValidationError(
                {"effective_to": "Must be on or after the start date."}
            )
        return attrs

    def create(self, validated_data: dict) -> LeavePolicy:
        return services.save_policy(LeavePolicy(**validated_data))

    def update(self, instance: LeavePolicy, validated_data: dict) -> LeavePolicy:
        for field, value in validated_data.items():
            setattr(instance, field, value)
        return services.save_policy(instance)


class ApproverRoleSerializer(serializers.ModelSerializer):
    """A role a chain's `role` step may name (`GET /leave-policies/approver-roles`)."""

    class Meta:
        model = Role
        fields = ("id", "name")
        read_only_fields = fields
