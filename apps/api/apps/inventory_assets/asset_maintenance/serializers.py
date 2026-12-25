"""Serializers for `/asset-maintenance`."""

from __future__ import annotations

from decimal import Decimal

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.fees_finance.models import ExpenseStatus, PaymentMethod
from apps.inventory_assets.models import AssetMaintenance


class PaymentMethodField(serializers.ChoiceField):
    """A payment method; the column's empty string reads as null."""

    def to_representation(self, value: str) -> str | None:
        return super().to_representation(value) or None


class CostFieldsSerializer(serializers.Serializer):
    """What finance is sent; `:complete` takes these fields as the record itself does."""

    cost = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=Decimal(0),
        required=False,
        allow_null=True,
        help_text="Net of tax.",
    )
    tax_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal(0), required=False, allow_null=True
    )
    expense_category_id = serializers.UUIDField(
        required=False,
        allow_null=True,
        help_text="Without one, the default category of the inventory settings is used.",
    )
    payment_method = PaymentMethodField(
        choices=PaymentMethod.choices, required=False, allow_null=True
    )

    def validate_payment_method(self, value: str | None) -> str:
        return value or ""


class AssetMaintenanceSerializer(CostFieldsSerializer, serializers.ModelSerializer):
    # Plain ids: `services` checks them, so a foreign, deleted and unknown row answer alike.
    asset_id = serializers.UUIDField(help_text="Cannot be changed later.")
    asset_tag = serializers.CharField(source="asset.asset_tag", read_only=True)
    asset_name = serializers.CharField(source="asset.name", read_only=True)
    supplier_id = serializers.UUIDField(required=False, allow_null=True)
    supplier_name = serializers.SerializerMethodField()
    expense_id = serializers.UUIDField(read_only=True, allow_null=True)
    expense_status = serializers.SerializerMethodField(
        help_text="Finance's decision on the recorded expense; null when none is recorded."
    )

    class Meta:
        model = AssetMaintenance
        fields = (
            "id",
            "asset_id",
            "asset_tag",
            "asset_name",
            "maintenance_type",
            "description",
            "status",
            "scheduled_on",
            "performed_on",
            "next_due_on",
            "started_at",
            "finished_at",
            "completed_by",
            "reported_by",
            "fault_description",
            "supplier_id",
            "supplier_name",
            "cost",
            "tax_amount",
            "expense_category_id",
            "payment_method",
            "expense_id",
            "expense_status",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "status",
            "started_at",
            "finished_at",
            "completed_by",
            "reported_by",
            "fault_description",
            "created_at",
            "updated_at",
        )

    def get_supplier_name(self, record: AssetMaintenance) -> str | None:
        return record.supplier.name if record.supplier else None

    @extend_schema_field(serializers.ChoiceField(choices=ExpenseStatus.choices, allow_null=True))
    def get_expense_status(self, record: AssetMaintenance) -> str | None:
        return record.expense.status if record.expense else None


class AssetMaintenanceCompleteSerializer(CostFieldsSerializer):
    """What is known once the work is done; a field left out keeps the record's value."""

    performed_on = serializers.DateField(
        required=False, allow_null=True, help_text="Today when left out. Not in the future."
    )
    next_due_on = serializers.DateField(
        required=False, allow_null=True, help_text="After `performed_on`."
    )
