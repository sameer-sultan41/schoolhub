"""Filters for `/asset-maintenance`."""

from __future__ import annotations

import django_filters

from apps.inventory_assets.models import AssetMaintenance


class AssetMaintenanceFilterSet(django_filters.FilterSet):
    asset_id = django_filters.UUIDFilter(field_name="asset_id")
    campus_id = django_filters.UUIDFilter(field_name="asset__campus_id")
    supplier_id = django_filters.UUIDFilter(field_name="supplier_id")
    next_due_before = django_filters.DateFilter(field_name="next_due_on", lookup_expr="lt")

    class Meta:
        model = AssetMaintenance
        fields = {"status": ["exact"], "maintenance_type": ["exact"]}
