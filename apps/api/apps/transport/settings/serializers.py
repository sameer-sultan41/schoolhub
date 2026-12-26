"""Serializers for `/transport-settings`."""

from __future__ import annotations

from rest_framework import serializers

from apps.transport.settings.services import PartMonth


class TransportSettingsSerializer(serializers.Serializer):
    """`GET /transport-settings`: the effective values, defaults applied."""

    part_month = serializers.ChoiceField(choices=PartMonth.choices, read_only=True)
    require_approval = serializers.BooleanField(read_only=True)
    fee_head_id = serializers.UUIDField(
        read_only=True,
        allow_null=True,
        help_text="The fee head transport is billed under. Null: riders are not billed.",
    )
    default_expense_category_id = serializers.UUIDField(
        read_only=True,
        allow_null=True,
        help_text="The expense category a maintenance cost is filed under when none is chosen.",
    )
    billing_starts_on = serializers.DateField(
        read_only=True,
        allow_null=True,
        help_text=(
            "First of the first month riders are billed for. Null until a fee head is first set."
        ),
    )


class TransportSettingsUpdateSerializer(serializers.Serializer):
    """`PATCH /transport-settings`: any subset of the keys. A null fee head stops billing."""

    part_month = serializers.ChoiceField(choices=PartMonth.choices, required=False)
    require_approval = serializers.BooleanField(required=False)
    fee_head_id = serializers.UUIDField(required=False, allow_null=True)
    default_expense_category_id = serializers.UUIDField(required=False, allow_null=True)
    billing_starts_on = serializers.DateField(
        required=False,
        allow_null=True,
        help_text=(
            "Any day of the first month to bill. Set to the current month when a fee head is "
            "first set; it can be moved but not removed."
        ),
    )


class TransportFeeHeadSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    code = serializers.CharField(read_only=True)
    name = serializers.CharField(read_only=True)


class TransportExpenseCategorySerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    code = serializers.CharField(read_only=True)
    name = serializers.CharField(read_only=True)


class TransportExpenseCategoryMetaSerializer(serializers.Serializer):
    finance_enabled = serializers.BooleanField(
        help_text="False: finance is off. True with an empty list: it has no active category."
    )


class TransportExpenseCategoryListSerializer(serializers.Serializer):
    """The documented envelope of both expense category lists; the view builds it itself."""

    data = TransportExpenseCategorySerializer(many=True)
    meta = TransportExpenseCategoryMetaSerializer()
