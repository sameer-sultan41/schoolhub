"""Serializers for `/stock-adjustments`."""

from __future__ import annotations

from rest_framework import serializers

from apps.inventory_assets.models import StockAdjustment, StockAdjustmentKind


class StockAdjustmentSerializer(serializers.ModelSerializer):
    stock_item_id = serializers.UUIDField(read_only=True)
    stock_item_name = serializers.CharField(source="stock_item.name", read_only=True)
    unit = serializers.CharField(source="stock_item.unit", read_only=True)
    campus_id = serializers.UUIDField(source="stock_item.campus_id", read_only=True)
    current_quantity = serializers.DecimalField(
        source="stock_item.current_quantity",
        max_digits=12,
        decimal_places=2,
        read_only=True,
        help_text="The item's balance now, not when the change was requested.",
    )
    movement_id = serializers.UUIDField(read_only=True, allow_null=True)
    stock_audit_id = serializers.UUIDField(
        read_only=True, allow_null=True, help_text="The stock audit whose close raised it."
    )

    class Meta:
        model = StockAdjustment
        fields = (
            "id",
            "stock_item_id",
            "stock_item_name",
            "unit",
            "campus_id",
            "current_quantity",
            "kind",
            "quantity_delta",
            "reason",
            "status",
            "requested_by",
            "decided_by",
            "decided_at",
            "decision_note",
            "movement_id",
            "stock_audit_id",
            "created_at",
        )
        read_only_fields = fields


class StockAdjustmentCreateSerializer(serializers.Serializer):
    # A plain id: `services` checks it, so a foreign, deleted and unknown row answer alike.
    stock_item_id = serializers.UUIDField()
    kind = serializers.ChoiceField(choices=StockAdjustmentKind.choices)
    quantity_delta = serializers.DecimalField(
        max_digits=12, decimal_places=2, help_text="Negative to reduce the stock."
    )
    reason = serializers.CharField(max_length=500)


class StockAdjustmentRejectSerializer(serializers.Serializer):
    decision_note = serializers.CharField(max_length=500)
