"""Filter set for `/drivers`."""

from __future__ import annotations

import django_filters

from apps.transport.models import Driver


class DriverFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="staff__campus_id")

    class Meta:
        model = Driver
        fields = {
            "status": ["exact"],
            "transport_role": ["exact"],
            "license_expiry": ["lte"],
        }
