"""Filters for `/stock-adjustments`."""

from __future__ import annotations

import django_filters

from apps.inventory_assets.models import StockAdjustment


class StockAdjustmentFilterSet(django_filters.FilterSet):
    stock_item_id = django_filters.UUIDFilter(field_name="stock_item_id")
    campus_id = django_filters.UUIDFilter(field_name="stock_item__campus_id")
    stock_audit_id = django_filters.UUIDFilter(field_name="stock_audit_id")

    class Meta:
        model = StockAdjustment
        fields = {"status": ["exact"], "kind": ["exact"]}
