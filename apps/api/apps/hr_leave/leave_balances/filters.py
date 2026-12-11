"""`/leave-balances` query filters."""

from __future__ import annotations

import django_filters

from apps.attendance.models import LeaveBalance
from apps.hr_leave.filters import filter_own_staff_rows


class LeaveBalanceFilterSet(django_filters.FilterSet):
    staff = django_filters.UUIDFilter(field_name="staff_id")
    leave_type = django_filters.UUIDFilter(field_name="leave_type_id")
    # The calendar year the leave year starts in (2026 for a 2026-27 session).
    year = django_filters.NumberFilter(field_name="period_start__year")
    # `true`: the caller's own balances (My leave); `false`: everyone else's.
    mine = django_filters.BooleanFilter(method="filter_mine")

    class Meta:
        model = LeaveBalance
        fields = ()

    def filter_mine(self, queryset, name, value):
        return filter_own_staff_rows(queryset, self.request.user, value)
