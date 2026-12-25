"""Serializers for `/inventory-stock-audits`."""

from __future__ import annotations

from decimal import Decimal

from drf_spectacular.utils import extend_schema_serializer
from rest_framework import serializers

from apps.inventory_assets.models import StockAudit, StockAuditItem
from apps.inventory_assets.stock_audits.services import MAX_LINES


# The library has a `StockAudit` too, and a schema name must be unique.
@extend_schema_serializer(component_name="InventoryStockAudit")
class StockAuditSerializer(serializers.ModelSerializer):
    """Reads the counts `services.with_progress` adds."""

    campus_id = serializers.UUIDField(read_only=True)
    campus_name = serializers.CharField(source="campus.name", read_only=True)
    asset_category_id = serializers.UUIDField(
        read_only=True, allow_null=True, help_text="Null when the audit covers every category."
    )
    asset_category_name = serializers.CharField(
        source="asset_category.name", read_only=True, allow_null=True, default=None
    )
    item_count = serializers.IntegerField(read_only=True)
    counted_count = serializers.IntegerField(read_only=True)
    variance_count = serializers.IntegerField(
        read_only=True, help_text="Counted items whose count differs from the balance."
    )

    class Meta:
        model = StockAudit
        fields = (
            "id",
            "campus_id",
            "campus_name",
            "asset_category_id",
            "asset_category_name",
            "status",
            "started_at",
            "closed_at",
            "closed_by",
            "item_count",
            "counted_count",
            "variance_count",
            "created_at",
        )
        read_only_fields = fields


class StockAuditItemSerializer(serializers.ModelSerializer):
    stock_item_id = serializers.UUIDField(read_only=True)
    stock_item_name = serializers.CharField(source="stock_item.name", read_only=True)
    unit = serializers.CharField(source="stock_item.unit", read_only=True)
    sku = serializers.CharField(source="stock_item.sku", read_only=True)
    variance = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        read_only=True,
        allow_null=True,
        help_text="Counted minus expected; negative when stock is missing.",
    )

    class Meta:
        model = StockAuditItem
        fields = (
            "stock_item_id",
            "stock_item_name",
            "unit",
            "sku",
            "expected_quantity",
            "counted_quantity",
            "variance",
            "counted_at",
            "note",
        )
        read_only_fields = fields
        extra_kwargs = {
            "expected_quantity": {"help_text": "The balance when the count was entered."}
        }


class StockAuditCreateSerializer(serializers.Serializer):
    # Plain ids: `services` checks them, so a foreign, deleted and unknown row answer alike.
    campus_id = serializers.UUIDField()
    asset_category_id = serializers.UUIDField(
        required=False,
        allow_null=True,
        help_text="Counts this category only, without its subcategories. Null counts all.",
    )


class StockAuditCountLineSerializer(serializers.Serializer):
    stock_item_id = serializers.UUIDField()
    counted_quantity = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=Decimal(0),
        allow_null=True,
        help_text="Null clears the count, so the item can be counted afresh.",
    )
    note = serializers.CharField(
        max_length=500,
        required=False,
        allow_blank=True,
        help_text="Left as it is when omitted.",
    )


class StockAuditCountSerializer(serializers.Serializer):
    items = StockAuditCountLineSerializer(many=True, allow_empty=False, max_length=MAX_LINES)
