"""Serializers for `/purchase-orders`."""

from __future__ import annotations

from rest_framework import serializers

from apps.inventory_assets.models import (
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseOrderItemType,
    PurchaseReceipt,
    PurchaseReceiptItem,
)
from apps.inventory_assets.purchase_orders.services.drafts import MAX_LINES
from apps.inventory_assets.stock_movements.services import SMALLEST_QUANTITY
from core.money import ZERO


class PurchaseOrderItemSerializer(serializers.ModelSerializer):
    stock_item_id = serializers.UUIDField(read_only=True, allow_null=True)
    stock_item_name = serializers.CharField(
        source="shown_item_name", read_only=True, default=None, allow_null=True
    )
    unit = serializers.CharField(
        source="shown_item_unit", read_only=True, default=None, allow_null=True
    )
    asset_category_id = serializers.UUIDField(read_only=True, allow_null=True)
    asset_category_name = serializers.CharField(
        source="asset_category.name", read_only=True, default=None, allow_null=True
    )

    class Meta:
        model = PurchaseOrderItem
        fields = (
            "id",
            "line_no",
            "item_type",
            "stock_item_id",
            "stock_item_name",
            "unit",
            "asset_category_id",
            "asset_category_name",
            "description",
            "quantity",
            "unit_price",
            "line_total",
            "received_quantity",
        )
        read_only_fields = fields


class PurchaseOrderListSerializer(serializers.ModelSerializer):
    supplier_id = serializers.UUIDField(read_only=True)
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    campus_id = serializers.UUIDField(read_only=True)
    campus_name = serializers.CharField(source="campus.name", read_only=True)
    line_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = PurchaseOrder
        fields = (
            "id",
            "po_no",
            "supplier_id",
            "supplier_name",
            "campus_id",
            "campus_name",
            "status",
            "expected_date",
            "total_amount",
            "line_count",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields


class PurchaseOrderSerializer(serializers.ModelSerializer):
    supplier_id = serializers.UUIDField(read_only=True)
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    campus_id = serializers.UUIDField(read_only=True)
    campus_name = serializers.CharField(source="campus.name", read_only=True)
    expense_category_id = serializers.UUIDField(read_only=True, allow_null=True)
    lines = PurchaseOrderItemSerializer(many=True, read_only=True)

    class Meta:
        model = PurchaseOrder
        fields = (
            "id",
            "po_no",
            "supplier_id",
            "supplier_name",
            "campus_id",
            "campus_name",
            "expense_category_id",
            "status",
            "expected_date",
            "subtotal",
            "tax_amount",
            "total_amount",
            "notes",
            "lines",
            "submitted_by",
            "submitted_at",
            "approval_tier",
            "auto_approved",
            "approved_by",
            "approved_at",
            "decision_note",
            "order_date",
            "ordered_at",
            "closed_short_reason",
            "cancel_reason",
            "created_by",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields


class PurchaseOrderLineSerializer(serializers.Serializer):
    item_type = serializers.ChoiceField(choices=PurchaseOrderItemType.choices)
    # Plain ids: `services` checks them, so a foreign, deleted and unknown row answer alike.
    stock_item_id = serializers.UUIDField(
        required=False, allow_null=True, help_text="For a stock item line, once per order."
    )
    asset_category_id = serializers.UUIDField(
        required=False, allow_null=True, help_text="For an asset line."
    )
    description = serializers.CharField(
        max_length=200, required=False, allow_blank=True, help_text="For an asset line."
    )
    quantity = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=SMALLEST_QUANTITY
    )
    unit_price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=ZERO)


# Never bound with `partial=True`: its lines would inherit that and lose their required fields.
class PurchaseOrderUpdateSerializer(serializers.Serializer):
    supplier_id = serializers.UUIDField(required=False)
    campus_id = serializers.UUIDField(required=False)
    expense_category_id = serializers.UUIDField(required=False, allow_null=True)
    expected_date = serializers.DateField(required=False, allow_null=True)
    tax_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=ZERO, required=False
    )
    notes = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    lines = PurchaseOrderLineSerializer(
        many=True,
        required=False,
        max_length=MAX_LINES,
        help_text="All lines of the order. An edit that sends them replaces the stored ones.",
    )


class PurchaseOrderCreateSerializer(PurchaseOrderUpdateSerializer):
    supplier_id = serializers.UUIDField()
    campus_id = serializers.UUIDField()


# The body of `:submit` and `:approve`, and part of `:reject` and `:receive` (ADR-0051).
class PurchaseOrderVersionSerializer(serializers.Serializer):
    updated_at = serializers.DateTimeField(
        help_text="The order's `updated_at` as the user saw it; 409 when it changed since."
    )


class PurchaseOrderRejectSerializer(PurchaseOrderVersionSerializer):
    decision_note = serializers.CharField(max_length=500)


class PurchaseOrderPlaceSerializer(serializers.Serializer):
    order_date = serializers.DateField(
        required=False,
        allow_null=True,
        default=None,
        help_text="When the order went to the supplier, never after the school's today; "
        "today when left out.",
    )


class PurchaseOrderCancelSerializer(serializers.Serializer):
    cancel_reason = serializers.CharField(max_length=500)


class PurchaseOrderCloseSerializer(serializers.Serializer):
    closed_short_reason = serializers.CharField(max_length=500)


class PurchaseReceiveLineSerializer(serializers.Serializer):
    id = serializers.UUIDField(help_text="The order line, listed once.")
    quantity = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=SMALLEST_QUANTITY,
        help_text="At most what is still to be received; whole on an asset line.",
    )


class PurchaseReceiveSerializer(PurchaseOrderVersionSerializer):
    received_on = serializers.DateField(
        help_text="From the day the order was placed to the school's today."
    )
    delivery_note_no = serializers.CharField(
        max_length=50, required=False, allow_blank=True, default=""
    )
    lines = PurchaseReceiveLineSerializer(many=True, allow_empty=False, max_length=MAX_LINES)


class PurchaseReceiptItemSerializer(serializers.ModelSerializer):
    purchase_order_item_id = serializers.UUIDField(read_only=True)
    line_no = serializers.IntegerField(source="purchase_order_item.line_no", read_only=True)
    item_type = serializers.ChoiceField(
        source="purchase_order_item.item_type",
        choices=PurchaseOrderItemType.choices,
        read_only=True,
    )
    stock_item_name = serializers.CharField(
        source="purchase_order_item.shown_item_name", read_only=True, default=None, allow_null=True
    )
    unit = serializers.CharField(
        source="purchase_order_item.shown_item_unit", read_only=True, default=None, allow_null=True
    )
    description = serializers.CharField(source="purchase_order_item.description", read_only=True)

    class Meta:
        model = PurchaseReceiptItem
        fields = (
            "id",
            "purchase_order_item_id",
            "line_no",
            "item_type",
            "stock_item_name",
            "unit",
            "description",
            "quantity",
        )
        read_only_fields = fields


class PurchaseReceiptSerializer(serializers.ModelSerializer):
    purchase_order_id = serializers.UUIDField(read_only=True)
    lines = PurchaseReceiptItemSerializer(many=True, read_only=True)

    class Meta:
        model = PurchaseReceipt
        fields = (
            "id",
            "purchase_order_id",
            "received_on",
            "delivery_note_no",
            "received_by",
            "created_at",
            "lines",
        )
        read_only_fields = fields


class OrderMatchLineSerializer(serializers.Serializer):
    line_id = serializers.UUIDField(source="line.pk")
    line_no = serializers.IntegerField(source="line.line_no")
    item_type = serializers.ChoiceField(
        source="line.item_type", choices=PurchaseOrderItemType.choices
    )
    stock_item_name = serializers.CharField(
        source="line.shown_item_name", default=None, allow_null=True
    )
    description = serializers.CharField(source="line.description")
    unit_price = serializers.DecimalField(source="line.unit_price", max_digits=12, decimal_places=2)
    ordered_quantity = serializers.DecimalField(
        source="line.quantity", max_digits=12, decimal_places=2
    )
    received_quantity = serializers.DecimalField(
        source="line.received_quantity", max_digits=12, decimal_places=2
    )
    remaining_quantity = serializers.DecimalField(max_digits=12, decimal_places=2)
    received_value = serializers.DecimalField(max_digits=12, decimal_places=2)


class OrderMatchSerializer(serializers.Serializer):
    """Every value but `billed_tax` is net of tax."""

    lines = OrderMatchLineSerializer(many=True)
    ordered = serializers.DecimalField(max_digits=12, decimal_places=2)
    received = serializers.DecimalField(max_digits=12, decimal_places=2)
    # Two digits more than one invoice has: this adds up all of the order's.
    billed = serializers.DecimalField(max_digits=14, decimal_places=2)
    billed_tax = serializers.DecimalField(max_digits=14, decimal_places=2)
    received_not_billed = serializers.DecimalField(max_digits=12, decimal_places=2)
