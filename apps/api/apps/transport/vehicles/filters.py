"""Filter set for `/vehicles`.

Foreign keys are explicit `UUIDFilter`s, as in `admissions/campaigns/filters.py`: a generated
`ModelChoiceFilter` validates against a queryset built without a bound tenant.
"""

from __future__ import annotations

import django_filters

from apps.transport.models import Vehicle


class VehicleFilterSet(django_filters.FilterSet):
    campus_id = django_filters.UUIDFilter(field_name="campus_id")

    class Meta:
        model = Vehicle
        fields = {
            "status": ["exact"],
            "vehicle_type": ["exact"],
            "insurance_expiry": ["lte"],
            "fitness_expiry": ["lte"],
        }
