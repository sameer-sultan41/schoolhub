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


class TransportSettingsUpdateSerializer(serializers.Serializer):
    """`PATCH /transport-settings`: any subset of the keys. A null fee head stops billing."""

    part_month = serializers.ChoiceField(choices=PartMonth.choices, required=False)
    require_approval = serializers.BooleanField(required=False)
    fee_head_id = serializers.UUIDField(required=False, allow_null=True)
    default_expense_category_id = serializers.UUIDField(required=False, allow_null=True)


class TransportFeeHeadSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    code = serializers.CharField(read_only=True)
    name = serializers.CharField(read_only=True)


class TransportExpenseCategorySerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    code = serializers.CharField(read_only=True)
    name = serializers.CharField(read_only=True)
