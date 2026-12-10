"""`/staff-leave-requests` query filters (hr-leave.md §16)."""

from __future__ import annotations

import django_filters

from apps.attendance.models import LeaveRequest
from apps.hr_leave.leave_requests.eligibility import decidable_request_ids


class StaffLeaveRequestFilterSet(django_filters.FilterSet):
    staff = django_filters.UUIDFilter(field_name="staff_id")
    leave_type = django_filters.UUIDFilter(field_name="leave_type_id")
    date__gte = django_filters.DateFilter(field_name="start_date", lookup_expr="gte")
    date__lte = django_filters.DateFilter(field_name="end_date", lookup_expr="lte")
    # The caller's approval queue: requests whose current step they may decide now.
    awaiting_me = django_filters.BooleanFilter(method="filter_awaiting_me")

    class Meta:
        model = LeaveRequest
        fields = {"status": ["exact"]}

    def filter_awaiting_me(self, queryset, name, value):
        decidable = decidable_request_ids(queryset, self.request.user.pk)
        if value:
            return queryset.filter(pk__in=decidable)
        return queryset.exclude(pk__in=decidable)
