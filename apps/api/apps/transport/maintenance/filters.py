"""Filter set for `/vehicle-maintenance`."""

from __future__ import annotations

import datetime

import django_filters
from django.db.models import QuerySet

from apps.transport.maintenance.due import jobs_due
from apps.transport.models import VehicleMaintenance


class VehicleMaintenanceFilterSet(django_filters.FilterSet):
    vehicle_id = django_filters.UUIDFilter(field_name="vehicle_id")
    campus_id = django_filters.UUIDFilter(field_name="vehicle__campus_id")
    due_by = django_filters.DateFilter(
        method="filter_due_by",
        help_text="Work due again by this date and not done since, on vehicles in use.",
    )

    class Meta:
        model = VehicleMaintenance
        fields = {
            "status": ["exact"],
            "maintenance_type": ["exact"],
            "performed_on": ["gte", "lte"],
        }

    def filter_due_by(
        self, queryset: QuerySet[VehicleMaintenance], name: str, value: datetime.date
    ) -> QuerySet[VehicleMaintenance]:
        return queryset.filter(pk__in=jobs_due(by=value).values("pk"))
