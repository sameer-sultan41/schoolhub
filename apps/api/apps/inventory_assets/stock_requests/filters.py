"""Filters for `/stock-requests` and `/stock-catalog`."""

from __future__ import annotations

import django_filters

from apps.inventory_assets.models import StockItem, StockRequest
from apps.inventory_assets.stock_requests.services import own_requests


class StockRequestFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="campus_id")
    mine = django_filters.BooleanFilter(
        method="filter_mine",
        help_text="True lists only the caller's own requests; false changes nothing.",
    )

    class Meta:
        model = StockRequest
        fields = {"status": ["exact"]}

    def filter_mine(self, queryset, name, value):
        """It only narrows what `get_queryset` returned, so it never shows more."""
        return queryset.filter(own_requests(self.request.user)) if value else queryset


class StockCatalogFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="campus_id")

    class Meta:
        model = StockItem
        fields: list[str] = []
