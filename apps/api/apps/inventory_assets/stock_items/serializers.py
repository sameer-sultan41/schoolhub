"""Serializers for `/stock-items`."""

from __future__ import annotations

from decimal import Decimal

from rest_framework import serializers

from apps.inventory_assets.models import PurchaseReceiptItem, StockItem


class StockItemSerializer(serializers.ModelSerializer):
    # Plain ids: `services` checks them, so a foreign, deleted and unknown row answer alike.
    asset_category_id = serializers.UUIDField(required=False, allow_null=True)
    campus_id = serializers.UUIDField(help_text="Cannot change after creation.")
    reorder_level = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal(0), required=False
    )
    opening_quantity = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=Decimal(0),
        required=False,
        write_only=True,
        help_text="On create only: recorded as the first movement.",
    )
    opening_unit_cost = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=Decimal(0),
        required=False,
        write_only=True,
        help_text="On create only, with an opening quantity.",
    )

    class Meta:
        model = StockItem
        fields = (
            "id",
            "name",
            "sku",
            "asset_category_id",
            "unit",
            "campus_id",
            "storage_location",
            "reorder_level",
            "current_quantity",
            "unit_cost",
            "status",
            "opening_quantity",
            "opening_unit_cost",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "current_quantity", "unit_cost", "created_at", "updated_at")
        extra_kwargs = {
            "unit": {"help_text": "Fixed after a movement and while an open record uses it."},
        }


class OpeningCostSerializer(serializers.Serializer):
    unit_cost = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal(0), help_text="The right opening cost."
    )


class PurchaseHistorySerializer(serializers.ModelSerializer):
    received_on = serializers.DateField(source="purchase_receipt.received_on", read_only=True)
    supplier_id = serializers.UUIDField(
        source="purchase_receipt.purchase_order.supplier_id", read_only=True
    )
    supplier_name = serializers.CharField(
        source="purchase_receipt.purchase_order.supplier.name", read_only=True
    )
    purchase_order_id = serializers.UUIDField(
        source="purchase_receipt.purchase_order_id", read_only=True
    )
    po_no = serializers.CharField(source="purchase_receipt.purchase_order.po_no", read_only=True)
    unit_price = serializers.DecimalField(
        source="purchase_order_item.unit_price", max_digits=12, decimal_places=2, read_only=True
    )

    class Meta:
        model = PurchaseReceiptItem
        fields = (
            "id",
            "received_on",
            "supplier_id",
            "supplier_name",
            "quantity",
            "unit_price",
            "purchase_order_id",
            "po_no",
        )
        read_only_fields = fields
