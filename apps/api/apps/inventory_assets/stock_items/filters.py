"""Filters for `/stock-items`."""

from __future__ import annotations

import django_filters
from django.db.models import F, Q

from apps.inventory_assets.models import StockItem

_BELOW_REORDER = Q(current_quantity__lte=F("reorder_level"))


class StockItemFilterSet(django_filters.FilterSet):
    asset_category_id = django_filters.UUIDFilter(field_name="asset_category_id")
    campus_id = django_filters.UUIDFilter(field_name="campus_id")
    below_reorder = django_filters.BooleanFilter(
        method="filter_below_reorder", help_text="At or below the reorder level."
    )

    class Meta:
        model = StockItem
        fields = {"status": ["exact"]}

    def filter_below_reorder(self, queryset, name, value):
        return queryset.filter(_BELOW_REORDER if value else ~_BELOW_REORDER)
