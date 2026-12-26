"""Serializer parts the resources that record an expense share."""

from __future__ import annotations

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers
from rest_framework.fields import empty

from apps.fees_finance.models import ExpenseStatus
from apps.inventory_assets.models import AssetMaintenance, PurchaseInvoice


class PaymentMethodField(serializers.ChoiceField):
    """A payment method; null in the API is the column's empty string."""

    def run_validation(self, data: Any = empty) -> str:
        return super().run_validation(data) or ""

    def to_representation(self, value: str) -> str | None:
        return super().to_representation(value) or None


class ExpenseResultSerializer(serializers.Serializer):
    """The expense a record has in finance."""

    expense_id = serializers.UUIDField(read_only=True, allow_null=True)
    expense_status = serializers.SerializerMethodField(
        help_text="Finance's decision on the recorded expense; null when none is recorded."
    )

    @extend_schema_field(serializers.ChoiceField(choices=ExpenseStatus.choices, allow_null=True))
    def get_expense_status(self, record: AssetMaintenance | PurchaseInvoice) -> str | None:
        return record.expense.status if record.expense else None
