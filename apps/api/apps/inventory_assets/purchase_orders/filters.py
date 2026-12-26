"""Filters for `/purchase-orders`."""

from __future__ import annotations

import django_filters

from apps.inventory_assets.models import PurchaseOrder


class PurchaseOrderFilterSet(django_filters.FilterSet):
    supplier_id = django_filters.UUIDFilter(field_name="supplier_id")
    campus_id = django_filters.UUIDFilter(field_name="campus_id")

    class Meta:
        model = PurchaseOrder
        fields = {"status": ["exact"]}
