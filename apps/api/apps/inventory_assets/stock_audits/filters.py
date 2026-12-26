"""Filters for `/inventory-stock-audits` and the items of one audit."""

from __future__ import annotations

import django_filters

from apps.inventory_assets.models import StockAudit, StockAuditItem


class StockAuditFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="campus_id")

    class Meta:
        model = StockAudit
        fields = {"status": ["exact"]}


class StockAuditItemFilterSet(django_filters.FilterSet):
    counted = django_filters.BooleanFilter(
        field_name="counted_quantity",
        lookup_expr="isnull",
        exclude=True,
        help_text="False lists the items that still have no count.",
    )

    class Meta:
        model = StockAuditItem
        fields: list[str] = []
