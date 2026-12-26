"""Filter set for `/student-transport-assignments`."""

from __future__ import annotations

import django_filters
from django.db.models import Q

from apps.transport.assignments.riders import riding_on
from apps.transport.models import StudentTransportAssignment


class TransportAssignmentFilterSet(django_filters.FilterSet):
    route_id = django_filters.UUIDFilter(field_name="route_id")
    student_id = django_filters.UUIDFilter(field_name="student_id")
    academic_session_id = django_filters.UUIDFilter(field_name="academic_session_id")
    stop_id = django_filters.UUIDFilter(method="filter_stop", label="Pickup or drop stop.")
    riding_on = django_filters.DateFilter(
        method="filter_riding_on",
        label="Who rides on this day, whatever the status says. Leaves out pending requests.",
    )

    class Meta:
        model = StudentTransportAssignment
        fields = {"status": ["exact"]}

    def filter_stop(self, queryset, name, value):
        return queryset.filter(Q(pickup_stop_id=value) | Q(drop_stop_id=value))

    def filter_riding_on(self, queryset, name, value):
        return riding_on(queryset, on=value)
