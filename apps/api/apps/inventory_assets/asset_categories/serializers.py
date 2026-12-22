"""Serializer for `/asset-categories`."""

from __future__ import annotations

from decimal import Decimal

from rest_framework import serializers

from apps.inventory_assets.models import AssetCategory


class AssetCategorySerializer(serializers.ModelSerializer):
    # A plain id: `services` checks it, so a foreign, deleted and unknown parent answer alike.
    parent_id = serializers.UUIDField(
        required=False, allow_null=True, help_text="Null for a root category."
    )
    depreciation_rate = serializers.DecimalField(
        max_digits=5,
        decimal_places=2,
        min_value=Decimal(0),
        max_value=Decimal(100),
        required=False,
        allow_null=True,
        help_text="Percent per year.",
    )

    class Meta:
        model = AssetCategory
        fields = ("id", "name", "parent_id", "depreciation_rate", "created_at", "updated_at")
        read_only_fields = ("id", "created_at", "updated_at")
