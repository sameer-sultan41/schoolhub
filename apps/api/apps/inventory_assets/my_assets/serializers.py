"""Serializers for `/my-assets`."""

from __future__ import annotations

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.inventory_assets.models import (
    OPEN_MAINTENANCE_STATUSES,
    AssetAssignment,
    AssetStatus,
    MaintenanceStatus,
)

MAX_FAULT_DESCRIPTION = 1000

REPAIR_STATUSES = [
    choice for choice in MaintenanceStatus.choices if choice[0] in OPEN_MAINTENANCE_STATUSES
]


class MyAssetSerializer(serializers.ModelSerializer):
    """An item as its holder sees it: no cost, supplier or repair notes."""

    asset_id = serializers.UUIDField(read_only=True)
    asset_tag = serializers.CharField(source="asset.asset_tag", read_only=True)
    asset_name = serializers.CharField(source="asset.name", read_only=True)
    category_name = serializers.CharField(
        source="asset.asset_category.name", read_only=True, allow_null=True, default=None
    )
    serial_no = serializers.CharField(source="asset.serial_no", read_only=True)
    asset_status = serializers.ChoiceField(
        source="asset.status", choices=AssetStatus.choices, read_only=True
    )
    repair_status = serializers.SerializerMethodField(
        help_text="The open repair that keeps the asset out of service; null when there is none."
    )

    class Meta:
        model = AssetAssignment
        fields = (
            "asset_id",
            "asset_tag",
            "asset_name",
            "category_name",
            "serial_no",
            "asset_status",
            "assigned_on",
            "due_back_on",
            "repair_status",
        )
        read_only_fields = fields

    @extend_schema_field(serializers.ChoiceField(choices=REPAIR_STATUSES, allow_null=True))
    def get_repair_status(self, assignment: AssetAssignment) -> str | None:
        # Annotated by `held_by`; a row read without it raises.
        status: str | None = vars(assignment)["repair_status"]
        return status


class FaultReportSerializer(serializers.Serializer):
    description = serializers.CharField(
        max_length=MAX_FAULT_DESCRIPTION, help_text="What is wrong. Not blank."
    )
