"""Serializers for `/stock-requests` and `/stock-catalog`."""

from __future__ import annotations

from rest_framework import serializers

from apps.inventory_assets.models import StockItem, StockRequest, StockRequestItem
from apps.inventory_assets.stock_movements.services import SMALLEST_QUANTITY
from apps.inventory_assets.stock_requests.services import MAX_LINES
from apps.school_organization.models import Campus


class StockCatalogItemSerializer(serializers.ModelSerializer):
    """What any staff member may see of a stock item: no quantity, cost, SKU or reorder data."""

    campus_id = serializers.UUIDField(read_only=True)

    class Meta:
        model = StockItem
        fields = ("id", "name", "unit", "campus_id")
        read_only_fields = fields


class StockCatalogCampusSerializer(serializers.ModelSerializer):
    class Meta:
        model = Campus
        fields = ("id", "name")
        read_only_fields = fields


class StockRequestItemSerializer(serializers.ModelSerializer):
    # The stock item: a request lists each one once, so it names the line in `:issue` too.
    item_id = serializers.UUIDField(source="stock_item_id", read_only=True)
    item_name = serializers.CharField(source="stock_item.name", read_only=True)
    unit = serializers.CharField(source="stock_item.unit", read_only=True)

    class Meta:
        model = StockRequestItem
        fields = ("item_id", "item_name", "unit", "quantity", "issued_quantity")
        read_only_fields = fields


class StockRequestSerializer(serializers.ModelSerializer):
    requested_by_staff_id = serializers.UUIDField(read_only=True)
    requested_by_staff_name = serializers.CharField(
        source="requested_by_staff.full_name", read_only=True
    )
    campus_id = serializers.UUIDField(read_only=True)
    campus_name = serializers.CharField(source="campus.name", read_only=True)
    items = StockRequestItemSerializer(many=True, read_only=True)

    class Meta:
        model = StockRequest
        fields = (
            "id",
            "requested_by_staff_id",
            "requested_by_staff_name",
            "campus_id",
            "campus_name",
            "needed_by",
            "purpose",
            "status",
            "decided_by",
            "decided_at",
            "decision_note",
            "items",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields


class StockRequestLineSerializer(serializers.Serializer):
    # A plain id: `services` checks it, so a foreign, deleted and unknown row answer alike.
    item_id = serializers.UUIDField(help_text="A stock item.")
    quantity = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=SMALLEST_QUANTITY
    )


class StockRequestCreateSerializer(serializers.Serializer):
    campus_id = serializers.UUIDField()
    needed_by = serializers.DateField(required=False, allow_null=True)
    purpose = serializers.CharField(max_length=500, required=False, allow_blank=True)
    items = StockRequestLineSerializer(many=True, allow_empty=False, max_length=MAX_LINES)


class StockRequestIssueSerializer(serializers.Serializer):
    updated_at = serializers.DateTimeField(
        help_text="The `updated_at` of the request as the user saw it."
    )
    items = StockRequestLineSerializer(many=True, allow_empty=False, max_length=MAX_LINES)


class StockRequestRejectSerializer(serializers.Serializer):
    decision_note = serializers.CharField(max_length=500)
