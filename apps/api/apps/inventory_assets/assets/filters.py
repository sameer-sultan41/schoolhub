"""Filters for `/assets`."""

from __future__ import annotations

import django_filters
from django.db.models import Q

from apps.inventory_assets.models import Asset, AssetStatus

_NEEDS_DETAILS = Q(serial_no="") & ~Q(status__in=[AssetStatus.DISPOSED, AssetStatus.LOST])


class AssetFilterSet(django_filters.FilterSet):
    asset_category_id = django_filters.UUIDFilter(field_name="asset_category_id")
    campus_id = django_filters.UUIDFilter(field_name="campus_id")
    supplier_id = django_filters.UUIDFilter(field_name="supplier_id")
    needs_details = django_filters.BooleanFilter(
        method="filter_needs_details",
        help_text="No serial number yet, and neither disposed nor lost.",
    )

    class Meta:
        model = Asset
        fields = {"status": ["exact"]}

    def filter_needs_details(self, queryset, name, value):
        return queryset.filter(_NEEDS_DETAILS if value else ~_NEEDS_DETAILS)
