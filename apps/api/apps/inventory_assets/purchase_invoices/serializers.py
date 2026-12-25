"""Serializers for `/purchase-invoices`."""

from __future__ import annotations

from rest_framework import serializers

from apps.fees_finance.models import PaymentMethod
from apps.inventory_assets.models import PurchaseInvoice
from apps.inventory_assets.serializers import ExpenseResultSerializer, PaymentMethodField
from core.money import MONEY_PRECISION, ZERO


class PurchaseInvoiceSerializer(ExpenseResultSerializer, serializers.ModelSerializer):
    """A supplier's bill for a received order."""

    # Plain ids: `services` checks them, so a foreign, deleted and unknown row answer alike.
    purchase_order_id = serializers.UUIDField(help_text="Cannot be changed later.")
    po_no = serializers.CharField(source="purchase_order.po_no", read_only=True)
    supplier_id = serializers.UUIDField(read_only=True)
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=MONEY_PRECISION, help_text="Net of tax."
    )
    tax_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=ZERO, required=False
    )
    payment_method = PaymentMethodField(
        choices=PaymentMethod.choices, required=False, allow_null=True
    )
    expense_category_id = serializers.UUIDField(
        required=False,
        allow_null=True,
        help_text="Where finance books it; the order's or the default one when not set.",
    )
    file_id = serializers.UUIDField(required=False, allow_null=True)
    variance_note = serializers.CharField(
        max_length=2000,
        required=False,
        allow_blank=True,
        help_text=(
            "Required when the order's invoices exceed the value of the received goods, and to be "
            "sent again, the same or not, when the amount is raised then. Finance reads it."
        ),
    )

    class Meta:
        model = PurchaseInvoice
        fields = (
            "id",
            "purchase_order_id",
            "po_no",
            "supplier_id",
            "supplier_name",
            "invoice_no",
            "invoice_date",
            "amount",
            "tax_amount",
            "payment_method",
            "expense_category_id",
            "file_id",
            "variance_note",
            "expense_id",
            "expense_status",
            "created_by",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("created_by",)
