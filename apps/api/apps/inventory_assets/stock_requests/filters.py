"""Filters for `/stock-requests` and `/stock-catalog`."""

from __future__ import annotations

import django_filters

from apps.inventory_assets.models import StockItem, StockRequest


class StockRequestFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="campus_id")

    class Meta:
        model = StockRequest
        fields = {"status": ["exact"]}


class StockCatalogFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="campus_id")

    class Meta:
        model = StockItem
        fields: list[str] = []
