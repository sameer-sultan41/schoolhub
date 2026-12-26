"""Serializers for `/asset-assignments` and the assign actions of `/assets`."""

from __future__ import annotations

import uuid

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.inventory_assets.models import AssetAssignment, ReturnCondition

MAX_BULK_ASSETS = 100


class AssetAssignmentSerializer(serializers.ModelSerializer):
    asset_id = serializers.UUIDField(read_only=True)
    asset_tag = serializers.CharField(source="asset.asset_tag", read_only=True)
    asset_name = serializers.CharField(source="asset.name", read_only=True)
    staff_id = serializers.UUIDField(read_only=True, allow_null=True)
    room_id = serializers.UUIDField(read_only=True, allow_null=True)
    holder_name = serializers.CharField(read_only=True, help_text="The staff member or room.")
    condition_on_return = serializers.SerializerMethodField()

    class Meta:
        model = AssetAssignment
        fields = (
            "id",
            "asset_id",
            "asset_tag",
            "asset_name",
            "assignee_type",
            "staff_id",
            "room_id",
            "holder_name",
            "assigned_on",
            "due_back_on",
            "returned_on",
            "condition_on_return",
            "status",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    @extend_schema_field(serializers.ChoiceField(choices=ReturnCondition.choices, allow_null=True))
    def get_condition_on_return(self, assignment: AssetAssignment) -> str | None:
        return assignment.condition_on_return or None


class AssetAssignSerializer(serializers.Serializer):
    """The holder and dates of a handover; `services` checks them."""

    staff_id = serializers.UUIDField(
        required=False, allow_null=True, help_text="Give either this or `room_id`."
    )
    room_id = serializers.UUIDField(
        required=False, allow_null=True, help_text="A room on the asset's campus."
    )
    assigned_on = serializers.DateField(help_text="Not in the future.")
    due_back_on = serializers.DateField(required=False, allow_null=True)


class AssetBulkAssignSerializer(AssetAssignSerializer):
    asset_ids = serializers.ListField(
        child=serializers.UUIDField(), min_length=1, max_length=MAX_BULK_ASSETS
    )

    def validate_asset_ids(self, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(set(value)) != len(value):
            raise serializers.ValidationError("An asset is listed more than once.")
        return value


class AssetReturnSerializer(serializers.Serializer):
    returned_on = serializers.DateField(help_text="Not in the future.")
    condition = serializers.ChoiceField(choices=ReturnCondition.choices)
