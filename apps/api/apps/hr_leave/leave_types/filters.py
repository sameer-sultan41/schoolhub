"""`/leave-types` query filters (moved from attendance with the route)."""

from __future__ import annotations

import django_filters

from apps.attendance.models import LeaveType


class LeaveTypeFilterSet(django_filters.FilterSet):
    class Meta:
        model = LeaveType
        fields = {"applies_to": ["exact"], "is_active": ["exact"]}
