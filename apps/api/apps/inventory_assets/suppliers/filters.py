"""Filters for `/suppliers`."""

from __future__ import annotations

import django_filters

from apps.inventory_assets.models import Supplier, SupplierTag


class SupplierFilterSet(django_filters.FilterSet):
    tag = django_filters.ChoiceFilter(
        choices=SupplierTag.choices, method="filter_tag", help_text="Sells this kind of goods."
    )

    class Meta:
        model = Supplier
        fields = {"status": ["exact"]}

    def filter_tag(self, queryset, name, value):
        return queryset.filter(categories__contains=[value])
