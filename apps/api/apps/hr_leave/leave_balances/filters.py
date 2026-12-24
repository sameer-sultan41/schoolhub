"""`/leave-balances` query filters."""

from __future__ import annotations

import django_filters

from apps.attendance.models import LeaveBalance


class LeaveBalanceFilterSet(django_filters.FilterSet):
    staff = django_filters.UUIDFilter(field_name="staff_id")
    leave_type = django_filters.UUIDFilter(field_name="leave_type_id")
    # The calendar year the leave year starts in (2026 for a 2026-27 session).
    year = django_filters.NumberFilter(field_name="period_start__year")

    class Meta:
        model = LeaveBalance
        fields = ()
