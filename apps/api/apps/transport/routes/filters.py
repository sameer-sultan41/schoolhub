"""Filter set for `/routes`."""

from __future__ import annotations

import django_filters

from apps.transport.models import Route


class RouteFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="campus_id")
    vehicle_id = django_filters.UUIDFilter(field_name="vehicle_id")

    class Meta:
        model = Route
        fields = {"status": ["exact"], "shift": ["exact"]}
