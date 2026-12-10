"""`/leave-policies` query filters."""

from __future__ import annotations

import django_filters

from apps.attendance.models import LeavePolicy


class LeavePolicyFilterSet(django_filters.FilterSet):
    leave_type_id = django_filters.UUIDFilter(field_name="leave_type_id")

    class Meta:
        model = LeavePolicy
        fields = {"is_active": ["exact"]}
