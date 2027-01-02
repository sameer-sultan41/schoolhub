"""Serializers for `/stock-movements`."""

from __future__ import annotations

from rest_framework import serializers

from apps.inventory_assets.models import StockMovement, StockMovementType
from apps.inventory_assets.stock_movements.services import SMALLEST_QUANTITY


class StockMovementSerializer(serializers.ModelSerializer):
    stock_item_id = serializers.UUIDField(read_only=True)
    stock_item_name = serializers.CharField(source="stock_item.name", read_only=True)
    unit = serializers.CharField(source="stock_item.unit", read_only=True)
    campus_id = serializers.UUIDField(source="stock_item.campus_id", read_only=True)
    issued_to_staff_id = serializers.UUIDField(read_only=True, allow_null=True)
    issued_to_staff_name = serializers.CharField(
        source="issued_to_staff.full_name", read_only=True, default=None, allow_null=True
    )
    purchase_order_item_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = StockMovement
        fields = (
            "id",
            "stock_item_id",
            "stock_item_name",
            "unit",
            "campus_id",
            "movement_type",
            "quantity",
            "quantity_delta",
            "unit_cost",
            "average_cost_after",
            "balance_after",
            "transfer_id",
            "issued_to_staff_id",
            "issued_to_staff_name",
            "purchase_order_item_id",
            "reference",
            "reason",
            "is_opening",
            "moved_at",
            "created_by",
        )
        read_only_fields = fields


class StockMovementCreateSerializer(serializers.Serializer):
    # Plain ids: `services` checks them, so a foreign, deleted and unknown row answer alike.
    stock_item_id = serializers.UUIDField()
    # The other types come from an approval, a purchase receipt or a transfer.
    movement_type = serializers.ChoiceField(
        choices=[
            (kind.value, kind.label)
            for kind in (StockMovementType.ISSUE_OUT, StockMovementType.RETURN_IN)
        ]
    )
    quantity = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=SMALLEST_QUANTITY
    )
    issued_to_staff_id = serializers.UUIDField(
        required=False,
        allow_null=True,
        help_text="Who received an issue, or brought a return back.",
    )
    reference = serializers.CharField(max_length=150, required=False, allow_blank=True)


class StockTransferSerializer(serializers.Serializer):
    from_item_id = serializers.UUIDField()
    to_item_id = serializers.UUIDField(help_text="The same SKU and unit, on another campus.")
    quantity = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=SMALLEST_QUANTITY
    )
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True)


class StockTransferResultSerializer(serializers.Serializer):
    outgoing = StockMovementSerializer(read_only=True)
    incoming = StockMovementSerializer(read_only=True)
