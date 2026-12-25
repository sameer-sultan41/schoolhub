"""Filters for `/purchase-invoices`."""

from __future__ import annotations

import django_filters

from apps.inventory_assets.models import PurchaseInvoice


class PurchaseInvoiceFilterSet(django_filters.FilterSet):
    purchase_order_id = django_filters.UUIDFilter(field_name="purchase_order_id")
    supplier_id = django_filters.UUIDFilter(field_name="supplier_id")

    class Meta:
        model = PurchaseInvoice
        fields: list[str] = []
