"""Filter set for `/vehicle-maintenance`."""

from __future__ import annotations

import django_filters

from apps.transport.models import VehicleMaintenance


class VehicleMaintenanceFilterSet(django_filters.FilterSet):
    vehicle_id = django_filters.UUIDFilter(field_name="vehicle_id")
    campus_id = django_filters.UUIDFilter(field_name="vehicle__campus_id")

    class Meta:
        model = VehicleMaintenance
        fields = {
            "status": ["exact"],
            "maintenance_type": ["exact"],
            "next_due_on": ["lte"],
            "performed_on": ["gte", "lte"],
        }
