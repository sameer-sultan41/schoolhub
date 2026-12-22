"""Serializer for `/assets`."""

from __future__ import annotations

from decimal import Decimal

from rest_framework import serializers

from apps.inventory_assets.models import Asset


class AssetSerializer(serializers.ModelSerializer):
    asset_tag = serializers.CharField(
        max_length=50,
        required=False,
        allow_blank=True,
        help_text="Leave blank on create to take the next tag of the school's pattern.",
    )
    # Plain ids: `services` checks them, so a foreign, deleted and unknown row answer alike.
    asset_category_id = serializers.UUIDField(required=False, allow_null=True)
    campus_id = serializers.UUIDField(help_text="Changes only while the asset is in store.")
    supplier_id = serializers.UUIDField(required=False, allow_null=True)
    photo_file_id = serializers.UUIDField(
        required=False, allow_null=True, help_text="An `inventory.asset-photo` upload."
    )
    purchase_cost = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal(0), required=False, allow_null=True
    )

    class Meta:
        model = Asset
        fields = (
            "id",
            "asset_tag",
            "name",
            "asset_category_id",
            "serial_no",
            "campus_id",
            "supplier_id",
            "purchase_date",
            "purchase_cost",
            "warranty_expiry",
            "photo_file_id",
            "condition",
            "status",
            "disposed_on",
            "disposed_by",
            "disposal_reason",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "status",
            "disposed_on",
            "disposed_by",
            "disposal_reason",
            "created_at",
            "updated_at",
        )

    def validate_asset_tag(self, value: str) -> str:
        if self.instance is not None and not value:
            raise serializers.ValidationError("An asset keeps a tag; enter one.")
        return value
