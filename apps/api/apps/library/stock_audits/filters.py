from __future__ import annotations

import django_filters

from apps.library.models import StockAudit


class StockAuditFilterSet(django_filters.FilterSet):
    # Explicit UUIDFilters: `Meta.fields` on a foreign key validates the id with no tenant bound.
    campus_id = django_filters.UUIDFilter(field_name="campus_id")
    category_id = django_filters.UUIDFilter(field_name="book_category_id")

    class Meta:
        model = StockAudit
        fields = {"status": ["exact"]}
