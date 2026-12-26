"""Filters for `/stock-movements`."""

from __future__ import annotations

import datetime
from zoneinfo import ZoneInfo

import django_filters

from apps.inventory_assets.models import StockMovement


class StockMovementFilterSet(django_filters.FilterSet):
    stock_item_id = django_filters.UUIDFilter(field_name="stock_item_id")
    campus_id = django_filters.UUIDFilter(field_name="stock_item__campus_id")
    date__gte = django_filters.DateFilter(
        method="filter_from", help_text="Moved on this day or later, in the school's time zone."
    )
    date__lte = django_filters.DateFilter(
        method="filter_to", help_text="Moved on this day or earlier, in the school's time zone."
    )

    class Meta:
        model = StockMovement
        fields = {"movement_type": ["exact"]}

    def _start_of(self, day: datetime.date) -> datetime.datetime:
        zone = ZoneInfo(self.request.tenant.timezone)
        return datetime.datetime.combine(day, datetime.time.min, tzinfo=zone)

    def filter_from(self, queryset, name, value):
        return queryset.filter(moved_at__gte=self._start_of(value))

    def filter_to(self, queryset, name, value):
        if value == datetime.date.max:  # There is no next day to stop at.
            return queryset
        return queryset.filter(moved_at__lt=self._start_of(value + datetime.timedelta(days=1)))
